const fs = require('fs');
const path = require('path');

const DATA_FILE = process.env.VERCEL
  ? path.join('/tmp', 'snapinvoice-data.json')
  : path.join(__dirname, '..', 'data.json');

const DEFAULTS = {
  settings: {
    businessName: "Matthew's Wedding Photography",
    businessEmail: 'matthew@weddingphotos.com',
    depositPercent: 30,
    fullRefundDays: 90,
    partialRefundDays: 30,
    partialRefundPercent: 50,
    minCancelNoticeDays: 7,
    quoteValidDays: 14,
    balanceDueDays: 14,
  },
  blockedDates: [],
  bookings: [],
  quotes: [],
  invoices: [],
  hermesInbox: [],
};

function load() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    }
  } catch (err) {
    console.warn('Could not load data.json, using defaults:', err.message);
  }
  const data = structuredClone(DEFAULTS);
  save(data);
  return data;
}

function save(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

let cache = load();

function getData() {
  return cache;
}

function persist() {
  save(cache);
}

function reset() {
  cache = structuredClone(DEFAULTS);
  persist();
}

function getBookedDates() {
  return cache.bookings
    .filter((b) => b.status === 'confirmed' || b.status === 'deposit_paid')
    .map((b) => b.weddingDate);
}

function isDateAvailable(date) {
  if (cache.blockedDates.includes(date)) return false;
  return !getBookedDates().includes(date);
}

function nextId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

module.exports = {
  getData,
  persist,
  reset,
  getBookedDates,
  isDateAvailable,
  nextId,
  DEFAULTS,
};
