# SnapInvoice + Hermes AI — Hackathon Demo

**Problem:** Matt runs a wedding photography business but can't send invoices until days later because he's always in the field.

**Solution:** Mobile-first studio manager with **Hermes AI** (email inbox + smart parsing), **automatic Stripe payments**, **availability calendar**, **quotes/presupuestos**, and **cancellation policy engine**.

---

## Quick Start (5 min)

```bash
npm install
cp .env.example .env
# Add your Stripe TEST secret key to .env
npm start
```

Open:
- **Matt's dashboard:** http://localhost:3000/index.html
- **Client booking page:** http://localhost:3000/book.html

For phone demo on same WiFi, set `BASE_URL=http://YOUR_LAPTOP_IP:3000` in `.env`.

---

## 90-Minute Team Split (5 people)

| Person | Task |
|--------|------|
| **1 – Backend/Stripe** | `.env`, Stripe keys, test payment flow end-to-end |
| **2 – Hermes demo** | Load demo email, create quote, send to "client" |
| **3 – Client flow** | `book.html` on phone — submit inquiry, accept quote, pay deposit |
| **4 – UI/Polish** | Calendar, settings, cancellation demo |
| **5 – Demo script** | Rehearse 3-min pitch below |

---

## 3-Minute Demo Script

1. **Problem** (15s): "Matt is at a wedding shoot. A couple emails him. He can't respond for 3 days and loses the booking."

2. **Client submits inquiry** (30s): Open `book.html` on phone → pick date → "We're getting married June 15, budget $4,000" → Send.

3. **Hermes AI** (45s): On Matt's dashboard → Hermes tab → new email appears → AI extracted date, package, budget, availability → draft reply ready → **Create Quote** → email with payment link.

4. **Automatic payment** (45s): Open quote link → Accept & Pay Deposit → Stripe test card `4242 4242 4242 4242` → date auto-blocked on calendar → booking created.

5. **Real-life details** (45s): Show cancellation policy in Settings → cancel a booking → refund calculated automatically → collect balance button for remaining payment.

---

## Features

### Hermes AI
- Parses client emails (name, date, budget, intent, package)
- Drafts professional reply for Matt
- One-click **Create Quote** → sends payment link
- Optional: add `OPENAI_API_KEY` for GPT-powered parsing

### Payments (Stripe)
- Deposit on quote acceptance (default 30%)
- Balance collection link
- Quick field invoices with Stripe Checkout

### Availability
- Dates auto-blocked when deposit paid
- Manual block for vacation days
- Live check on client booking page

### Cancellation Policy
- ≥90 days: 100% refund
- 30–90 days: 50% refund
- <30 days: deposit non-refundable
- All configurable in Settings

### Quotes (Presupuestos)
- Valid for 14 days (configurable)
- Shows deposit + balance breakdown
- Converts to booking on payment

---

## Stripe Test Card

```
Number: 4242 4242 4242 4242
Expiry: any future date
CVC: any 3 digits
```

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/hermes/inbox` | Matt's AI inbox |
| POST | `/api/inquire` | Client inquiry (public) |
| POST | `/api/hermes/:id/create-quote` | Quote from email |
| POST | `/api/quotes/:id/accept` | Stripe deposit checkout |
| POST | `/api/bookings/:id/cancel` | Cancel + refund calc |
| GET | `/api/availability` | Calendar data |

---

## Optional: Real Gmail (post-hackathon)

For production, connect Gmail API with OAuth. For the hackathon demo, the flow is:
- Clients use `book.html` (simulates emailing Matt)
- Matt uses **Open in Gmail** to send the AI-drafted reply
- Hermes inbox = Matt's unified notification center

Add `OPENAI_API_KEY` in `.env` for smarter parsing.
