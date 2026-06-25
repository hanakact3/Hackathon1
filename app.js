const STORAGE_KEY = 'snapinvoice-local-invoices';
const PACKAGES = {
  engagement: { name: 'Engagement Session', price: 800 },
  wedding: { name: 'Full Wedding Day Coverage', price: 3500 },
  album: { name: 'Wedding + Premium Album', price: 4500 },
  extra: { name: 'Extra Hour', price: 600 },
};

let settings = {};
let hermesInbox = [];
let bookings = [];
let quotes = [];
let availability = { bookedDates: [], blockedDates: [] };
let pendingInvoice = null;
let sentInvoices = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
let selectedHermesId = null;

const toast = document.getElementById('toast');
const hermesList = document.getElementById('hermes-list');
const hermesDetail = document.getElementById('hermes-detail');
const hermesEmpty = document.getElementById('hermes-empty');

function fmt(n) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
}

function fmtDate(d) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(d + 'T12:00:00'));
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text ?? '';
  return div.innerHTML;
}

function showToast(msg) {
  toast.textContent = msg;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3500);
}

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

async function refreshAll() {
  try {
    [settings, hermesInbox, bookings, quotes, availability] = await Promise.all([
      api('/api/settings'),
      api('/api/hermes/inbox'),
      api('/api/bookings'),
      api('/api/quotes'),
      api('/api/availability'),
    ]);
    document.getElementById('business-name').textContent = settings.businessName;
    renderStats();
    renderHermes();
    renderBookings();
    renderQuotes();
    renderCalendar();
    renderInvoiceHistory();
    loadSettingsForm();
    document.getElementById('booking-link').textContent = `${location.origin}/book.html`;
  } catch (err) {
    showToast('Server offline — run npm start');
  }
}

function renderStats() {
  const unread = hermesInbox.filter((m) => !m.read).length;
  const revenue = bookings.reduce((s, b) => s + (b.amountPaid || 0), 0);
  document.getElementById('stat-inbox').textContent = unread;
  document.getElementById('stat-bookings').textContent = bookings.filter((b) => b.status !== 'cancelled').length;
  document.getElementById('stat-revenue').textContent = fmt(revenue);
  document.getElementById('hermes-badge').textContent = unread;
}

function urgencyClass(u) {
  if (u === 'high') return 'urgency-high';
  if (u === 'medium') return 'urgency-medium';
  return 'urgency-low';
}

function renderHermes() {
  const unread = hermesInbox.filter((m) => !m.read).length;
  hermesEmpty.style.display = hermesInbox.length ? 'none' : 'block';
  hermesList.innerHTML = '';

  hermesInbox.forEach((msg) => {
    const a = msg.analysis || {};
    const li = document.createElement('li');
    li.className = `hermes-item ${msg.read ? '' : 'unread'} ${selectedHermesId === msg.id ? 'selected' : ''}`;
    li.innerHTML = `
      <div class="hermes-item-top">
        <strong>${escapeHtml(msg.fromName)}</strong>
        <span class="urgency ${urgencyClass(a.urgency)}">${a.urgency || 'new'}</span>
      </div>
      <div class="hermes-subject">${escapeHtml(msg.subject)}</div>
      <div class="hermes-summary">${escapeHtml(a.summary || msg.body.slice(0, 80))}</div>
      <div class="hermes-meta">
        ${a.weddingDate ? `📅 ${fmtDate(a.weddingDate)}` : ''}
        ${a.dateAvailable === false ? '<span class="badge-warn">Date taken</span>' : a.dateAvailable ? '<span class="badge-ok">Available</span>' : ''}
        ${a.intent ? `<span class="intent-tag">${a.intent}</span>` : ''}
      </div>
    `;
    li.onclick = () => openHermesDetail(msg.id);
    hermesList.appendChild(li);
  });

  if (selectedHermesId) {
    const msg = hermesInbox.find((m) => m.id === selectedHermesId);
    if (msg) renderHermesDetail(msg);
  }
}

async function openHermesDetail(id) {
  selectedHermesId = id;
  const msg = hermesInbox.find((m) => m.id === id);
  if (!msg) return;

  if (!msg.read) {
    await api(`/api/hermes/${id}`, { method: 'PATCH', body: JSON.stringify({ read: true }) });
    msg.read = true;
    renderStats();
  }
  renderHermesDetail(msg);
  renderHermes();
}

function renderHermesDetail(msg) {
  const a = msg.analysis || {};
  hermesDetail.classList.remove('hidden');
  hermesDetail.innerHTML = `
    <div class="hermes-detail-header">
      <h3>${escapeHtml(msg.subject)}</h3>
      <span class="text-muted">${escapeHtml(msg.fromEmail)} · ${new Date(msg.receivedAt).toLocaleString()}</span>
    </div>
    <div class="hermes-ai-box">
      <div class="hermes-ai-label">🤖 Hermes AI Analysis <span class="ai-badge">${a.confidence === 'ai' ? 'GPT' : 'Smart parse'}</span></div>
      <div class="analysis-grid">
        <div><span>Client</span><strong>${escapeHtml(a.clientName)}</strong></div>
        <div><span>Date</span><strong>${a.weddingDate ? fmtDate(a.weddingDate) : '—'}</strong></div>
        <div><span>Intent</span><strong>${a.intent}</strong></div>
        <div><span>Package</span><strong>${escapeHtml(a.suggestedPackageName)} · ${fmt(a.suggestedPrice)}</strong></div>
        <div><span>Availability</span><strong>${a.dateAvailable === false ? '❌ Taken' : a.dateAvailable ? '✅ Open' : '—'}</strong></div>
        <div><span>Urgency</span><strong class="${urgencyClass(a.urgency)}">${a.urgency}</strong></div>
      </div>
      <p class="ai-summary">${escapeHtml(a.summary)}</p>
    </div>
    <div class="email-body">${escapeHtml(msg.body).replace(/\n/g, '<br>')}</div>
    <div class="draft-reply">
      <div class="hermes-ai-label">✉️ Draft Reply</div>
      <pre>${escapeHtml(msg.draftReply)}</pre>
      <button type="button" class="btn btn-secondary btn-sm" onclick="copyDraft('${msg.id}')">Copy reply</button>
    </div>
    <div class="hermes-actions">
      <button type="button" class="btn btn-primary" id="create-quote-from-hermes">Create Quote → Send Payment Link</button>
      <a href="mailto:${encodeURIComponent(msg.fromEmail)}?subject=${encodeURIComponent('Re: ' + msg.subject)}&body=${encodeURIComponent(msg.draftReply)}" class="btn btn-secondary">Open in Gmail</a>
    </div>
  `;

  document.getElementById('create-quote-from-hermes').onclick = async () => {
    try {
      const { quote, acceptUrl } = await api(`/api/hermes/${msg.id}/create-quote`, { method: 'POST' });
      await refreshAll();
      const mailto = `mailto:${quote.clientEmail}?subject=${encodeURIComponent('Your quote ' + quote.number)}&body=${encodeURIComponent(
        `Hi ${quote.clientName},\n\nHere's your personalized quote:\n${acceptUrl}\n\nAccept online and pay your ${quote.depositPercent}% deposit to secure ${fmtDate(quote.weddingDate)}.\n\nMatthew`
      )}`;
      window.location.href = mailto;
      showToast(`Quote ${quote.number} created ✉️`);
    } catch (err) {
      showToast(err.message);
    }
  };
}

window.copyDraft = (id) => {
  const msg = hermesInbox.find((m) => m.id === id);
  if (msg) {
    navigator.clipboard.writeText(msg.draftReply);
    showToast('Draft copied!');
  }
};

function renderBookings() {
  const list = document.getElementById('bookings-list');
  const empty = document.getElementById('bookings-empty');
  const active = bookings.filter((b) => b.status !== 'cancelled');

  empty.classList.toggle('hidden', active.length > 0);
  list.innerHTML = '';

  active.forEach((b) => {
    const li = document.createElement('li');
    li.className = 'history-item booking-item';
    const statusMap = {
      deposit_paid: { text: 'Deposit paid', cls: 'status-sent' },
      confirmed: { text: 'Fully paid', cls: 'status-paid' },
    };
    const st = statusMap[b.status] || { text: b.status, cls: 'status-pending' };

    li.innerHTML = `
      <div class="history-info">
        <strong>${escapeHtml(b.clientName)}</strong>
        <span>${b.number} · ${fmtDate(b.weddingDate)}</span>
        <span class="history-status ${st.cls}">${st.text}</span>
        <span class="text-muted">${escapeHtml(b.service)} · ${fmt(b.amount)}</span>
      </div>
      <div class="history-right">
        <div class="history-amount">${fmt(b.amountPaid || 0)} paid</div>
        <div class="booking-actions">
          ${!b.balancePaid && b.depositPaid ? `<button class="btn-link pay-balance" data-id="${b.id}">Collect balance</button>` : ''}
          <button class="btn-link cancel-booking" data-id="${b.id}">Cancel</button>
        </div>
      </div>
    `;
    list.appendChild(li);
  });

  list.querySelectorAll('.cancel-booking').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Cancel this booking? Refund will be calculated per policy.')) return;
      try {
        const { refund } = await api(`/api/bookings/${btn.dataset.id}/cancel`, { method: 'POST' });
        showToast(`Cancelled · Refund: ${fmt(refund.refundAmount)} (${refund.refundPercent}%)`);
        await refreshAll();
      } catch (err) {
        showToast(err.message);
      }
    };
  });

  list.querySelectorAll('.pay-balance').forEach((btn) => {
    btn.onclick = async () => {
      try {
        const { url } = await api(`/api/bookings/${btn.dataset.id}/pay-balance`, { method: 'POST' });
        window.open(url, '_blank');
      } catch (err) {
        showToast(err.message);
      }
    };
  });
}

function renderQuotes() {
  const list = document.getElementById('quotes-list');
  const empty = document.getElementById('quotes-empty');
  empty.classList.toggle('hidden', quotes.length > 0);
  list.innerHTML = '';

  quotes.forEach((q) => {
    const li = document.createElement('li');
    li.className = 'history-item';
    const statusCls = q.status === 'accepted' ? 'status-paid' : q.status === 'expired' ? 'status-cancelled' : 'status-sent';
    li.innerHTML = `
      <div class="history-info">
        <strong>${escapeHtml(q.clientName)}</strong>
        <span>${q.number} · ${fmtDate(q.weddingDate)}</span>
        <span class="history-status ${statusCls}">${q.status}</span>
      </div>
      <div class="history-right">
        <div class="history-amount">${fmt(q.amount)}</div>
        ${q.status === 'pending' ? `<button class="btn-link send-quote" data-id="${q.id}">Send link</button>` : ''}
      </div>
    `;
    list.appendChild(li);
  });

  list.querySelectorAll('.send-quote').forEach((btn) => {
    btn.onclick = () => {
      const q = quotes.find((x) => x.id === btn.dataset.id);
      const url = `${location.origin}/quote.html?id=${q.id}`;
      const mailto = `mailto:${q.clientEmail}?subject=${encodeURIComponent('Quote ' + q.number)}&body=${encodeURIComponent(
        `Hi ${q.clientName},\n\nView and accept your quote:\n${url}\n\nMatthew`
      )}`;
      window.location.href = mailto;
    };
  });
}

function renderCalendar() {
  const grid = document.getElementById('calendar-grid');
  const booked = new Set(availability.bookedDates);
  const blocked = new Set(availability.blockedDates);

  const today = new Date();
  const months = [];
  for (let i = 0; i < 3; i++) {
    const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
    months.push({ year: d.getFullYear(), month: d.getMonth() });
  }

  grid.innerHTML = months.map(({ year, month }) => {
    const name = new Date(year, month).toLocaleString('en', { month: 'long', year: 'numeric' });
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstDay = new Date(year, month, 1).getDay();
    let cells = '';
    for (let i = 0; i < firstDay; i++) cells += '<span class="cal-empty"></span>';
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      let cls = 'cal-day dot-free';
      if (booked.has(iso)) cls = 'cal-day dot-booked';
      else if (blocked.has(iso)) cls = 'cal-day dot-blocked';
      const clickable = blocked.has(iso) ? `data-unblock="${iso}" title="Click to unblock"` : '';
      cells += `<span class="${cls}" ${clickable}>${day}</span>`;
    }
    return `<div class="cal-month"><h4>${name}</h4><div class="cal-days">${cells}</div></div>`;
  }).join('');

  grid.querySelectorAll('[data-unblock]').forEach((el) => {
    el.onclick = async () => {
      await api(`/api/availability/block/${el.dataset.unblock}`, { method: 'DELETE' });
      await refreshAll();
      showToast('Date unblocked');
    };
  });
}

function loadSettingsForm() {
  document.getElementById('deposit-percent').value = settings.depositPercent;
  document.getElementById('full-refund-days').value = settings.fullRefundDays;
  document.getElementById('partial-refund-days').value = settings.partialRefundDays;
  document.getElementById('partial-refund-percent').value = settings.partialRefundPercent;
  document.getElementById('min-cancel-days').value = settings.minCancelNoticeDays;
  document.getElementById('quote-valid-days').value = settings.quoteValidDays;
}

// ─── Quick Invoice (local + Stripe) ─────────────────────────────────────────

function generateInvoiceNumber() {
  return `INV-${new Date().getFullYear()}-${String(sentInvoices.length + 1).padStart(4, '0')}`;
}

async function createStripePaymentLink(invoice) {
  return api('/api/create-checkout-session', {
    method: 'POST',
    body: JSON.stringify({
      amount: invoice.amount,
      clientEmail: invoice.clientEmail,
      clientName: invoice.clientName,
      invoiceNumber: invoice.number,
      invoiceId: invoice.id,
      service: invoice.service,
    }),
  });
}

function buildInvoiceHtml(invoice) {
  const paySection = invoice.paymentUrl
    ? `<a href="${escapeHtml(invoice.paymentUrl)}" target="_blank" class="invoice-pay-link">💳 Pay ${fmt(invoice.amount)}</a>`
    : `<div class="invoice-pay-loading">Generating payment link...</div>`;

  return `
    <div class="invoice-header">
      <div><div class="invoice-brand">📸 ${escapeHtml(settings.businessName)}</div></div>
      <div class="invoice-meta"><strong>${invoice.number}</strong>${fmtDate(invoice.createdAt)}</div>
    </div>
    <div class="invoice-client"><h3>Bill To</h3><p>${escapeHtml(invoice.clientName)}</p></div>
    <div style="font-size:0.85rem;color:var(--text-muted);margin-bottom:0.75rem">Wedding: ${fmtDate(invoice.weddingDate)}</div>
    <div class="invoice-line"><span>${escapeHtml(invoice.service)}</span><span>${fmt(invoice.amount)}</span></div>
    <div class="invoice-total"><span>Total</span><span>${fmt(invoice.amount)}</span></div>
    ${invoice.notes ? `<div class="invoice-notes">${escapeHtml(invoice.notes)}</div>` : ''}
    ${paySection}
  `;
}

async function openPreview(invoice) {
  pendingInvoice = { ...invoice, status: 'pending' };
  document.getElementById('pay-now-btn').disabled = true;
  document.getElementById('send-invoice-btn').disabled = true;
  document.getElementById('invoice-preview').innerHTML = buildInvoiceHtml(pendingInvoice);
  document.getElementById('preview-modal').classList.remove('hidden');

  try {
    const data = await createStripePaymentLink(pendingInvoice);
    pendingInvoice.paymentUrl = data.url;
    document.getElementById('invoice-preview').innerHTML = buildInvoiceHtml(pendingInvoice);
    document.getElementById('pay-now-btn').disabled = false;
    document.getElementById('send-invoice-btn').disabled = false;
  } catch (err) {
    showToast(err.message);
  }
}

function renderInvoiceHistory() {
  const list = document.getElementById('invoice-history');
  list.innerHTML = sentInvoices.length
    ? sentInvoices.map((inv) => `
      <li class="history-item">
        <div class="history-info"><strong>${escapeHtml(inv.clientName)}</strong><span>${inv.number}</span></div>
        <div class="history-amount">${fmt(inv.amount)}</div>
      </li>`).join('')
    : '<li class="empty-state"><p>No invoices sent yet</p></li>';
}

// ─── Event listeners ────────────────────────────────────────────────────────

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

document.getElementById('seed-demo-btn').onclick = async () => {
  await api('/api/demo/seed', { method: 'POST' });
  await refreshAll();
  showToast('Demo email loaded in Hermes!');
};

document.getElementById('block-date-btn').onclick = async () => {
  const date = document.getElementById('block-date').value;
  if (!date) return;
  await api('/api/availability/block', { method: 'POST', body: JSON.stringify({ date }) });
  await refreshAll();
  showToast(`${fmtDate(date)} blocked`);
};

document.getElementById('settings-form').onsubmit = async (e) => {
  e.preventDefault();
  settings = await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({
      depositPercent: +document.getElementById('deposit-percent').value,
      fullRefundDays: +document.getElementById('full-refund-days').value,
      partialRefundDays: +document.getElementById('partial-refund-days').value,
      partialRefundPercent: +document.getElementById('partial-refund-percent').value,
      minCancelNoticeDays: +document.getElementById('min-cancel-days').value,
      quoteValidDays: +document.getElementById('quote-valid-days').value,
    }),
  });
  showToast('Settings saved');
};

document.getElementById('copy-link-btn').onclick = () => {
  navigator.clipboard.writeText(`${location.origin}/book.html`);
  showToast('Booking link copied!');
};

document.getElementById('new-quote-btn').onclick = () => document.getElementById('quote-modal').classList.remove('hidden');
document.querySelectorAll('[data-close-quote]').forEach((el) => {
  el.onclick = () => document.getElementById('quote-modal').classList.add('hidden');
});

document.getElementById('quote-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const quote = await api('/api/quotes', {
      method: 'POST',
      body: JSON.stringify({
        clientName: document.getElementById('q-name').value,
        clientEmail: document.getElementById('q-email').value,
        weddingDate: document.getElementById('q-date').value,
        package: document.getElementById('q-package').value,
      }),
    });
    document.getElementById('quote-modal').classList.add('hidden');
    await refreshAll();
    switchTab('quotes');
    showToast(`Quote ${quote.number} created`);
  } catch (err) {
    showToast(err.message);
  }
};

document.getElementById('package').onchange = () => {
  const custom = document.getElementById('package').value.startsWith('custom');
  document.getElementById('custom-amount-group').classList.toggle('hidden', !custom);
};

document.getElementById('invoice-form').onsubmit = (e) => {
  e.preventDefault();
  const pkg = document.getElementById('package').value;
  let amount, service;
  if (pkg.startsWith('custom')) {
    amount = parseFloat(document.getElementById('custom-amount').value);
    service = 'Custom Service';
  } else {
    [amount, service] = pkg.split('|');
    amount = parseFloat(amount);
  }
  openPreview({
    id: crypto.randomUUID(),
    number: generateInvoiceNumber(),
    clientName: document.getElementById('client-name').value,
    clientEmail: document.getElementById('client-email').value,
    weddingDate: document.getElementById('wedding-date').value,
    service,
    amount,
    notes: document.getElementById('notes').value,
    createdAt: new Date().toISOString().slice(0, 10),
  });
};

document.querySelectorAll('[data-close]').forEach((el) => {
  el.onclick = () => document.getElementById('preview-modal').classList.add('hidden');
});

document.getElementById('send-invoice-btn').onclick = () => {
  if (!pendingInvoice?.paymentUrl) return;
  const inv = { ...pendingInvoice, sentAt: new Date().toISOString(), status: 'sent' };
  sentInvoices.unshift(inv);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sentInvoices));
  renderInvoiceHistory();
  const body = encodeURIComponent(
    `Hi ${inv.clientName},\n\nInvoice ${inv.number}\nAmount: ${fmt(inv.amount)}\n\nPay here: ${inv.paymentUrl}\n\nMatthew`
  );
  window.location.href = `mailto:${inv.clientEmail}?subject=${encodeURIComponent('Invoice ' + inv.number)}&body=${body}`;
  document.getElementById('preview-modal').classList.add('hidden');
  showToast('Invoice sent!');
};

document.getElementById('pay-now-btn').onclick = () => {
  if (pendingInvoice?.paymentUrl) window.open(pendingInvoice.paymentUrl, '_blank');
};

document.getElementById('wedding-date').valueAsDate = new Date();

refreshAll();
setInterval(refreshAll, 15000);
