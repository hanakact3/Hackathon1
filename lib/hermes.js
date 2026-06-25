/**
 * Hermes AI — parses client inquiries and drafts responses for Matt.
 * Works offline with heuristics; uses OpenAI when OPENAI_API_KEY is set.
 */

const PACKAGES = {
  engagement: { name: 'Engagement Session', price: 800 },
  wedding: { name: 'Full Wedding Day Coverage', price: 3500 },
  album: { name: 'Wedding + Premium Album', price: 4500 },
  extra: { name: 'Extra Hour', price: 600 },
};

function extractEmail(text) {
  const match = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/i);
  return match ? match[0].toLowerCase() : null;
}

function extractDate(text) {
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (slash) {
    const m = slash[1].padStart(2, '0');
    const d = slash[2].padStart(2, '0');
    return `${slash[3]}-${m}-${d}`;
  }

  const months = {
    january: '01', february: '02', march: '03', april: '04',
    may: '05', june: '06', july: '07', august: '08',
    september: '09', october: '10', november: '11', december: '12',
    enero: '01', febrero: '02', marzo: '03', abril: '04',
    mayo: '05', junio: '06', julio: '07', agosto: '08',
    septiembre: '09', octubre: '10', noviembre: '11', diciembre: '12',
  };

  const named = text.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d{2}))?/i
  );
  if (named) {
    const month = months[named[1].toLowerCase()];
    const day = named[2].padStart(2, '0');
    const year = named[3] || String(new Date().getFullYear() + 1);
    return `${year}-${month}-${day}`;
  }
  return null;
}

function extractBudget(text) {
  const patterns = [
    /\$\s*([\d,]+(?:\.\d{2})?)/,
    /(\d{1,2}(?:,\d{3})+)\s*(?:usd|dollars?|dlls?)?/i,
    /budget\s*(?:of|around|~|:)?\s*\$?\s*([\d,]+)/i,
    /presupuesto\s*(?:de|aprox|:)?\s*\$?\s*([\d,]+)/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return parseFloat(m[1].replace(/,/g, ''));
  }
  return null;
}

function detectPackage(text) {
  const lower = text.toLowerCase();
  if (/album|álbum|premium album/.test(lower)) return 'album';
  if (/engagement|compromiso|pre-?wedding|sesión de compromiso/.test(lower)) return 'engagement';
  if (/extra hour|hora extra|additional hour/.test(lower)) return 'extra';
  if (/wedding|boda|matrimonio|full day|día completo/.test(lower)) return 'wedding';
  return null;
}

function extractName(text, fromEmail) {
  if (fromEmail) {
    const local = fromEmail.split('@')[0];
    const parts = local.split(/[._-]/).filter(Boolean);
    if (parts.length >= 2) {
      return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' & ');
    }
  }

  const hi = text.match(/(?:hi|hello|hola|dear)\s+([A-Z][a-z]+(?:\s*(?:&|and|y)\s*[A-Z][a-z]+)?)/);
  if (hi) return hi[1];

  const signed = text.match(/(?:thanks|thank you|saludos|atentamente),?\s*\n?\s*([A-Z][a-z]+(?:\s*(?:&|and|y)\s*[A-Z][a-z]+)?)/);
  if (signed) return signed[1];

  return 'New Client';
}

function detectIntent(text) {
  const lower = text.toLowerCase();
  if (/cancel|cancellation|cancelar|anular/.test(lower)) return 'cancellation';
  if (/reschedule|change date|cambiar fecha|reprogramar/.test(lower)) return 'reschedule';
  if (/quote|presupuesto|estimate|cotizaci|pricing|how much|cuánto/.test(lower)) return 'quote';
  if (/book|reserve|available|disponib|hire|contrat|interested in your/.test(lower)) return 'booking';
  return 'inquiry';
}

function detectUrgency(text, weddingDate) {
  if (/urgent|asap|this week|lo antes posible|urgente/.test(text.toLowerCase())) return 'high';
  if (weddingDate) {
    const days = (new Date(weddingDate) - new Date()) / (1000 * 60 * 60 * 24);
    if (days < 60) return 'high';
    if (days < 120) return 'medium';
  }
  return 'low';
}

function suggestPackage(budget, detected) {
  if (detected && PACKAGES[detected]) return detected;
  if (!budget) return 'wedding';
  if (budget >= 4000) return 'album';
  if (budget >= 3000) return 'wedding';
  if (budget >= 700) return 'engagement';
  return 'engagement';
}

function buildDraftReply(analysis, settings) {
  const pkg = PACKAGES[analysis.suggestedPackage];
  const depositPct = settings.depositPercent || 30;
  const deposit = Math.round(pkg.price * depositPct / 100);

  const templates = {
    booking: `Hi ${analysis.clientName},

Thank you for reaching out about your wedding photography! I'd love to be part of your special day${analysis.weddingDate ? ` on ${analysis.weddingDate}` : ''}.

Based on your message, I recommend our **${pkg.name}** package at $${pkg.price.toLocaleString()}. To secure your date, a ${depositPct}% deposit ($${deposit.toLocaleString()}) is due upon booking.

${analysis.dateAvailable === false ? "⚠️ Note: Your requested date may already be booked — I'll confirm availability shortly.\n\n" : ''}Cancellation policy: full refund if cancelled ${settings.fullRefundDays}+ days before the event; ${settings.partialRefundPercent}% refund ${settings.partialRefundDays}-${settings.fullRefundDays} days out.

Would you like me to send a formal quote with a secure payment link?

Warm regards,
Matthew`,

    quote: `Hi ${analysis.clientName},

Happy to provide a quote! For ${analysis.weddingDate ? `your date (${analysis.weddingDate})` : 'your wedding'}, I suggest:

**${pkg.name}** — $${pkg.price.toLocaleString()}
• Deposit (${depositPct}%): $${deposit.toLocaleString()} due to hold the date
• Balance due 14 days before the wedding

I'll attach a detailed quote you can review and accept online with one click.

Best,
Matthew`,

    cancellation: `Hi ${analysis.clientName},

I'm sorry to hear you need to cancel. Per our policy:
• ${settings.fullRefundDays}+ days before event: 100% refund
• ${settings.partialRefundDays}-${settings.fullRefundDays} days: ${settings.partialRefundPercent}% refund
• Under ${settings.partialRefundDays} days: deposit non-refundable

I'll review your booking and process any applicable refund within 3 business days.

Matthew`,

    reschedule: `Hi ${analysis.clientName},

No problem — let's find a new date that works. Please share 2-3 alternative dates and I'll check my calendar right away.

Matthew`,

    inquiry: `Hi ${analysis.clientName},

Thanks for your message! I'd love to learn more about your wedding plans${analysis.weddingDate ? ` for ${analysis.weddingDate}` : ''}. Our packages start at $800 (engagement) and $3,500 (full wedding day).

Can I send you a personalized quote?

Matthew`,
  };

  return templates[analysis.intent] || templates.inquiry;
}

async function analyzeWithOpenAI(text, fromEmail) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Extract wedding photography inquiry data as JSON: clientName, clientEmail, weddingDate (YYYY-MM-DD or null), budget (number or null), intent (booking|quote|cancellation|reschedule|inquiry), suggestedPackage (engagement|wedding|album|extra), urgency (low|medium|high), summary (one sentence), language (en|es).`,
          },
          { role: 'user', content: `From: ${fromEmail || 'unknown'}\n\n${text}` },
        ],
      }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const parsed = JSON.parse(data.choices[0].message.content);
    return parsed;
  } catch {
    return null;
  }
}

async function analyzeInquiry({ subject, body, fromEmail, bookedDates = [] }) {
  const text = `${subject || ''}\n${body}`.trim();
  const ai = await analyzeWithOpenAI(text, fromEmail);

  const weddingDate = ai?.weddingDate || extractDate(text);
  const budget = ai?.budget ?? extractBudget(text);
  const detectedPkg = ai?.suggestedPackage || detectPackage(text);
  const suggestedPackage = suggestPackage(budget, detectedPkg);
  const pkg = PACKAGES[suggestedPackage];

  const dateAvailable = weddingDate
    ? !bookedDates.includes(weddingDate)
    : null;

  const analysis = {
    clientName: ai?.clientName || extractName(text, fromEmail),
    clientEmail: ai?.clientEmail || fromEmail || extractEmail(text),
    weddingDate,
    budget: budget || pkg.price,
    intent: ai?.intent || detectIntent(text),
    suggestedPackage,
    suggestedPackageName: pkg.name,
    suggestedPrice: pkg.price,
    urgency: ai?.urgency || detectUrgency(text, weddingDate),
    summary: ai?.summary || `${detectIntent(text)} from ${extractName(text, fromEmail)}${weddingDate ? ` for ${weddingDate}` : ''}`,
    language: ai?.language || (/hola|boda|presupuesto|cancelar/i.test(text) ? 'es' : 'en'),
    dateAvailable,
    confidence: ai ? 'ai' : 'heuristic',
  };

  return analysis;
}

function draftReply(analysis, settings) {
  return buildDraftReply(analysis, settings);
}

module.exports = {
  PACKAGES,
  analyzeInquiry,
  draftReply,
};
