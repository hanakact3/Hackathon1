require('dotenv').config();

const express = require('express');
const path = require('path');
const Stripe = require('stripe');
const store = require('./lib/store');
const hermes = require('./lib/hermes');
const policy = require('./lib/policy');

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL
  || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : `http://localhost:${PORT}`);

const stripeKey = process.env.STRIPE_SECRET_KEY;
const stripe = stripeKey ? new Stripe(stripeKey) : null;

if (!stripe) {
  console.warn('\n⚠️  STRIPE_SECRET_KEY not set — payments disabled until .env is configured\n');
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Root and friendly URLs (needed for Vercel serverless)
app.get('/', (_req, res) => res.redirect('/index.html'));
app.get('/book', (_req, res) => res.redirect('/book.html'));

['index', 'book', 'quote', 'success', 'cancel'].forEach((page) => {
  app.get(`/${page}.html`, (_req, res) => {
    res.sendFile(path.join(__dirname, `${page}.html`));
  });
});

['styles.css', 'app.js', 'book.js'].forEach((file) => {
  app.get(`/${file}`, (_req, res) => {
    res.sendFile(path.join(__dirname, file));
  });
});

function requireStripe(_req, res, next) {
  if (!stripe) {
    return res.status(503).json({
      error: 'Stripe not configured. Add STRIPE_SECRET_KEY to .env',
    });
  }
  next();
}

// ─── Health ────────────────────────────────────────────────────────────────

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, stripe: !!stripe, hermes: true });
});

// ─── Settings ──────────────────────────────────────────────────────────────

app.get('/api/settings', (_req, res) => {
  res.json(store.getData().settings);
});

app.put('/api/settings', (req, res) => {
  const data = store.getData();
  data.settings = { ...data.settings, ...req.body };
  store.persist();
  res.json(data.settings);
});

// ─── Availability ──────────────────────────────────────────────────────────

app.get('/api/availability', (_req, res) => {
  const data = store.getData();
  res.json({
    bookedDates: store.getBookedDates(),
    blockedDates: data.blockedDates,
    bookings: data.bookings
      .filter((b) => b.status !== 'cancelled')
      .map((b) => ({
        weddingDate: b.weddingDate,
        clientName: b.clientName,
        status: b.status,
      })),
  });
});

app.get('/api/availability/check/:date', (req, res) => {
  const available = store.isDateAvailable(req.params.date);
  res.json({ date: req.params.date, available });
});

app.post('/api/availability/block', (req, res) => {
  const { date } = req.body;
  if (!date) return res.status(400).json({ error: 'Date required' });
  const data = store.getData();
  if (!data.blockedDates.includes(date)) {
    data.blockedDates.push(date);
    data.blockedDates.sort();
    store.persist();
  }
  res.json({ blockedDates: data.blockedDates });
});

app.delete('/api/availability/block/:date', (req, res) => {
  const data = store.getData();
  data.blockedDates = data.blockedDates.filter((d) => d !== req.params.date);
  store.persist();
  res.json({ blockedDates: data.blockedDates });
});

// ─── Hermes AI Inbox ───────────────────────────────────────────────────────

app.get('/api/hermes/inbox', (_req, res) => {
  const inbox = store.getData().hermesInbox.sort(
    (a, b) => new Date(b.receivedAt) - new Date(a.receivedAt)
  );
  res.json(inbox);
});

app.post('/api/hermes/inbox', async (req, res) => {
  try {
    const { subject, body, fromEmail, fromName } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Message body required' });

    const data = store.getData();
    const analysis = await hermes.analyzeInquiry({
      subject,
      body,
      fromEmail,
      bookedDates: store.getBookedDates(),
    });

    const message = {
      id: store.nextId('msg'),
      fromEmail: fromEmail || analysis.clientEmail || 'unknown@client.com',
      fromName: fromName || analysis.clientName,
      subject: subject || 'New inquiry',
      body: body.trim(),
      receivedAt: new Date().toISOString(),
      read: false,
      analysis,
      draftReply: hermes.draftReply(analysis, data.settings),
      status: 'new',
    };

    data.hermesInbox.unshift(message);
    store.persist();

    res.json({ message, notifyMatt: true });
  } catch (err) {
    console.error('Hermes error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/hermes/:id/create-quote', (req, res) => {
  const data = store.getData();
  const msg = data.hermesInbox.find((m) => m.id === req.params.id);
  if (!msg) return res.status(404).json({ error: 'Message not found' });

  const a = msg.analysis;
  const pkg = hermes.PACKAGES[a.suggestedPackage] || hermes.PACKAGES.wedding;
  const settings = data.settings;
  const deposit = Math.round(pkg.price * settings.depositPercent / 100);

  const quote = {
    id: store.nextId('quote'),
    number: `Q-${new Date().getFullYear()}-${String(data.quotes.length + 1).padStart(4, '0')}`,
    clientName: a.clientName,
    clientEmail: a.clientEmail || msg.fromEmail,
    weddingDate: a.weddingDate,
    package: a.suggestedPackage,
    service: pkg.name,
    amount: pkg.price,
    depositAmount: deposit,
    depositPercent: settings.depositPercent,
    balanceAmount: pkg.price - deposit,
    notes: `Quote generated by Hermes AI from client inquiry`,
    status: 'pending',
    validUntil: new Date(Date.now() + settings.quoteValidDays * 86400000).toISOString().slice(0, 10),
    createdAt: new Date().toISOString(),
    hermesMessageId: msg.id,
    cancellationPolicy: {
      fullRefundDays: settings.fullRefundDays,
      partialRefundDays: settings.partialRefundDays,
      partialRefundPercent: settings.partialRefundPercent,
    },
  };

  data.quotes.unshift(quote);
  msg.status = 'quoted';
  msg.read = true;
  store.persist();

  res.json({ quote, acceptUrl: `${BASE_URL}/quote.html?id=${quote.id}` });
});

app.patch('/api/hermes/:id', (req, res) => {
  const data = store.getData();
  const msg = data.hermesInbox.find((m) => m.id === req.params.id);
  if (!msg) return res.status(404).json({ error: 'Not found' });
  Object.assign(msg, req.body);
  store.persist();
  res.json(msg);
});

// ─── Quotes ─────────────────────────────────────────────────────────────────

app.get('/api/quotes', (_req, res) => {
  res.json(store.getData().quotes);
});

app.get('/api/quotes/:id', (req, res) => {
  const quote = store.getData().quotes.find((q) => q.id === req.params.id);
  if (!quote) return res.status(404).json({ error: 'Quote not found' });
  res.json(quote);
});

app.post('/api/quotes', (req, res) => {
  const data = store.getData();
  const settings = data.settings;
  const {
    clientName, clientEmail, weddingDate, package: pkgKey,
    amount, service, notes,
  } = req.body;

  if (!clientName || !clientEmail || !weddingDate) {
    return res.status(400).json({ error: 'Client name, email, and wedding date required' });
  }

  if (!store.isDateAvailable(weddingDate)) {
    return res.status(409).json({ error: 'Date is not available' });
  }

  const pkg = hermes.PACKAGES[pkgKey] || { name: service || 'Custom', price: amount };
  const total = amount || pkg.price;
  const deposit = Math.round(total * settings.depositPercent / 100);

  const quote = {
    id: store.nextId('quote'),
    number: `Q-${new Date().getFullYear()}-${String(data.quotes.length + 1).padStart(4, '0')}`,
    clientName,
    clientEmail,
    weddingDate,
    package: pkgKey || 'custom',
    service: service || pkg.name,
    amount: total,
    depositAmount: deposit,
    depositPercent: settings.depositPercent,
    balanceAmount: total - deposit,
    notes: notes || '',
    status: 'pending',
    validUntil: new Date(Date.now() + settings.quoteValidDays * 86400000).toISOString().slice(0, 10),
    createdAt: new Date().toISOString(),
    cancellationPolicy: {
      fullRefundDays: settings.fullRefundDays,
      partialRefundDays: settings.partialRefundDays,
      partialRefundPercent: settings.partialRefundPercent,
    },
  };

  data.quotes.unshift(quote);
  store.persist();
  res.json(quote);
});

app.post('/api/quotes/:id/accept', requireStripe, async (req, res) => {
  try {
    const data = store.getData();
    const quote = data.quotes.find((q) => q.id === req.params.id);
    if (!quote) return res.status(404).json({ error: 'Quote not found' });
    if (quote.status === 'accepted') return res.status(400).json({ error: 'Already accepted' });
    if (quote.status === 'expired') return res.status(400).json({ error: 'Quote expired' });

    if (new Date(quote.validUntil) < new Date()) {
      quote.status = 'expired';
      store.persist();
      return res.status(400).json({ error: 'Quote has expired' });
    }

    if (!store.isDateAvailable(quote.weddingDate)) {
      return res.status(409).json({ error: 'Date is no longer available' });
    }

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'usd',
          product_data: {
            name: `${quote.service} — Deposit (${quote.depositPercent}%)`,
            description: `${quote.number} · Wedding ${quote.weddingDate}`,
          },
          unit_amount: Math.round(quote.depositAmount * 100),
        },
        quantity: 1,
      }],
      mode: 'payment',
      customer_email: quote.clientEmail,
      success_url: `${BASE_URL}/success.html?session_id={CHECKOUT_SESSION_ID}&quote_id=${quote.id}&type=deposit`,
      cancel_url: `${BASE_URL}/quote.html?id=${quote.id}`,
      metadata: {
        type: 'deposit',
        quoteId: quote.id,
        weddingDate: quote.weddingDate,
      },
    });

    quote.stripeSessionId = session.id;
    store.persist();

    res.json({ url: session.url, sessionId: session.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Bookings ───────────────────────────────────────────────────────────────

app.get('/api/bookings', (_req, res) => {
  res.json(store.getData().bookings);
});

app.get('/api/bookings/:id', (req, res) => {
  const booking = store.getData().bookings.find((b) => b.id === req.params.id);
  if (!booking) return res.status(404).json({ error: 'Not found' });
  res.json(booking);
});

app.post('/api/bookings/:id/cancel', (req, res) => {
  const data = store.getData();
  const booking = data.bookings.find((b) => b.id === req.params.id);
  if (!booking) return res.status(404).json({ error: 'Not found' });

  const check = policy.canCancel(booking, data.settings);
  if (!check.allowed) {
    return res.status(400).json({ error: check.reason });
  }

  const refund = policy.calculateRefund(booking, data.settings);
  booking.status = 'cancelled';
  booking.cancelledAt = new Date().toISOString();
  booking.refund = refund;
  store.persist();

  res.json({ booking, refund });
});

app.post('/api/bookings/:id/pay-balance', requireStripe, async (req, res) => {
  try {
    const data = store.getData();
    const booking = data.bookings.find((b) => b.id === req.params.id);
    if (!booking) return res.status(404).json({ error: 'Not found' });
    if (booking.balancePaid) return res.status(400).json({ error: 'Balance already paid' });

    const balance = booking.balanceAmount || (booking.amount - (booking.depositAmount || 0));

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'usd',
          product_data: {
            name: `${booking.service} — Balance Payment`,
            description: `Booking ${booking.number}`,
          },
          unit_amount: Math.round(balance * 100),
        },
        quantity: 1,
      }],
      mode: 'payment',
      customer_email: booking.clientEmail,
      success_url: `${BASE_URL}/success.html?session_id={CHECKOUT_SESSION_ID}&booking_id=${booking.id}&type=balance`,
      cancel_url: `${BASE_URL}/book.html`,
      metadata: { type: 'balance', bookingId: booking.id },
    });

    res.json({ url: session.url });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Invoices (Stripe) ─────────────────────────────────────────────────────

app.post('/api/create-checkout-session', requireStripe, async (req, res) => {
  try {
    const { amount, clientEmail, clientName, invoiceNumber, invoiceId, service, type = 'invoice' } = req.body;

    if (!amount || amount <= 0 || !clientEmail || !invoiceId || !invoiceNumber) {
      return res.status(400).json({ error: 'Missing required invoice fields' });
    }

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'usd',
          product_data: {
            name: service || 'Wedding Photography Service',
            description: `${invoiceNumber} — ${clientName}`,
          },
          unit_amount: Math.round(amount * 100),
        },
        quantity: 1,
      }],
      mode: 'payment',
      customer_email: clientEmail,
      success_url: `${BASE_URL}/success.html?session_id={CHECKOUT_SESSION_ID}&invoice_id=${encodeURIComponent(invoiceId)}`,
      cancel_url: `${BASE_URL}/cancel.html?invoice_id=${encodeURIComponent(invoiceId)}`,
      metadata: { invoiceId, invoiceNumber, clientName, type },
    });

    res.json({ url: session.url, sessionId: session.id });
  } catch (err) {
    console.error('Stripe error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/session-status/:sessionId', requireStripe, async (req, res) => {
  try {
    const session = await stripe.checkout.sessions.retrieve(req.params.sessionId);
    const meta = session.metadata || {};

    if (session.payment_status === 'paid') {
      finalizePayment(session, meta);
    }

    res.json({
      status: session.payment_status,
      paid: session.payment_status === 'paid',
      amountTotal: session.amount_total,
      customerEmail: session.customer_email,
      metadata: meta,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function finalizePayment(session, meta) {
  const data = store.getData();
  const amount = session.amount_total / 100;

  if (meta.type === 'deposit' && meta.quoteId) {
    const quote = data.quotes.find((q) => q.id === meta.quoteId);
    if (quote && quote.status !== 'accepted') {
      quote.status = 'accepted';
      quote.acceptedAt = new Date().toISOString();

      const booking = {
        id: store.nextId('book'),
        number: `BK-${new Date().getFullYear()}-${String(data.bookings.length + 1).padStart(4, '0')}`,
        quoteId: quote.id,
        clientName: quote.clientName,
        clientEmail: quote.clientEmail,
        weddingDate: quote.weddingDate,
        service: quote.service,
        package: quote.package,
        amount: quote.amount,
        depositAmount: quote.depositAmount,
        balanceAmount: quote.balanceAmount,
        amountPaid: amount,
        depositPaid: true,
        balancePaid: false,
        status: 'deposit_paid',
        createdAt: new Date().toISOString(),
        cancellationPolicy: quote.cancellationPolicy,
      };
      data.bookings.unshift(booking);
    }
  }

  if (meta.type === 'balance' && meta.bookingId) {
    const booking = data.bookings.find((b) => b.id === meta.bookingId);
    if (booking) {
      booking.balancePaid = true;
      booking.amountPaid = (booking.amountPaid || 0) + amount;
      booking.status = 'confirmed';
      booking.balancePaidAt = new Date().toISOString();
    }
  }

  store.persist();
}

// ─── Client inquiry (public) ───────────────────────────────────────────────

app.post('/api/inquire', async (req, res) => {
  try {
    const { name, email, weddingDate, message, package: pkgKey } = req.body;
    if (!name || !email || !message) {
      return res.status(400).json({ error: 'Name, email, and message required' });
    }

    const subject = weddingDate
      ? `Booking inquiry for ${weddingDate}`
      : 'Wedding photography inquiry';

    const body = [
      'Hi Matthew,',
      '',
      message,
      '',
      `Name: ${name}`,
      `Email: ${email}`,
      weddingDate ? `Wedding date: ${weddingDate}` : '',
      pkgKey ? `Package interest: ${pkgKey}` : '',
    ].filter(Boolean).join('\n');

    const data = store.getData();
    const analysis = await hermes.analyzeInquiry({
      subject,
      body,
      fromEmail: email,
      bookedDates: store.getBookedDates(),
    });

    if (weddingDate) analysis.weddingDate = weddingDate;
    if (pkgKey && hermes.PACKAGES[pkgKey]) {
      analysis.suggestedPackage = pkgKey;
      analysis.suggestedPrice = hermes.PACKAGES[pkgKey].price;
      analysis.suggestedPackageName = hermes.PACKAGES[pkgKey].name;
    }

    const msg = {
      id: store.nextId('msg'),
      fromEmail: email,
      fromName: name,
      subject,
      body,
      receivedAt: new Date().toISOString(),
      read: false,
      analysis,
      draftReply: hermes.draftReply(analysis, data.settings),
      status: 'new',
    };

    data.hermesInbox.unshift(msg);
    store.persist();

    res.json({
      ok: true,
      message: 'Inquiry sent! Matthew will respond within 24 hours.',
      hermesId: msg.id,
      dateAvailable: analysis.weddingDate ? store.isDateAvailable(analysis.weddingDate) : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Demo seed ──────────────────────────────────────────────────────────────

app.post('/api/demo/seed', (_req, res) => {
  const data = store.getData();

  const sampleInquiry = {
    id: store.nextId('msg'),
    fromEmail: 'sarah.james@gmail.com',
    fromName: 'Sarah & James',
    subject: 'Wedding photography for June 15, 2026',
    body: `Hi Matthew,

We're getting married on June 15, 2026 in Toronto and love your portfolio! We're looking for full wedding day coverage. Our budget is around $4,000.

Could you let us know if you're available?

Thanks!
Sarah & James`,
    receivedAt: new Date().toISOString(),
    read: false,
    status: 'new',
  };

  sampleInquiry.analysis = {
    clientName: 'Sarah & James',
    clientEmail: 'sarah.james@gmail.com',
    weddingDate: '2026-06-15',
    budget: 4000,
    intent: 'booking',
    suggestedPackage: 'wedding',
    suggestedPackageName: 'Full Wedding Day Coverage',
    suggestedPrice: 3500,
    urgency: 'medium',
    summary: 'Booking inquiry from Sarah & James for June 15, 2026',
    language: 'en',
    dateAvailable: store.isDateAvailable('2026-06-15'),
    confidence: 'heuristic',
  };
  sampleInquiry.draftReply = hermes.draftReply(sampleInquiry.analysis, data.settings);

  data.hermesInbox.unshift(sampleInquiry);
  store.persist();
  res.json({ ok: true, message: sampleInquiry });
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log('\n✅ SnapInvoice + Hermes AI running');
    console.log(`   Matt dashboard:  ${BASE_URL}/index.html`);
    console.log(`   Client booking:    ${BASE_URL}/book.html`);
    console.log(`   Stripe:            ${stripe ? 'test mode (4242 4242 4242 4242)' : '⚠ not configured'}`);
    console.log(`   Hermes AI:         ${process.env.OPENAI_API_KEY ? 'OpenAI enabled' : 'heuristic mode'}\n`);
  });
}

module.exports = app;
