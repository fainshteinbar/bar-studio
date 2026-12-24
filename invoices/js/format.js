// Formatting for documents and the app. Pure functions, no dependencies.
// Numbers, dates and money are always returned for display inside an LTR-isolated element.

const moneyFormats = new Map();

// 9400 or "9400.00" (Postgres numeric arrives as a string) -> "₪9,400.00"
export function money(value, currency = 'ILS') {
  if (value === null || value === undefined || value === '') return '';
  let f = moneyFormats.get(currency);
  if (!f) {
    f = new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2 });
    moneyFormats.set(currency, f);
  }
  return f.format(Number(value));
}

// "2026-10-18" (or a Date) -> "18.10.2026". Date-only strings are read as calendar dates, never shifted by time zone.
export function date(value) {
  if (!value) return '';
  const s = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : s;
}

// 1 -> "1", 2.5 -> "2.5", "1.000" -> "1"
export function qty(value) {
  const n = Number(value);
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3)));
}

// "INV-2026-0012" -> "0012"
export function sequence(number) {
  const m = /-(\d{4,})$/.exec(number || '');
  return m ? m[1] : '';
}

export const CURRENCY_NAMES = { ILS: 'ILS ₪', USD: 'USD $', EUR: 'EUR €', THB: 'THB ฿' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// What a document adds up to: lines, discount, total. Counted in agorot, the same rounding as the database.
export function totals({ items = [], discount_type: type, discount_value: value }) {
  const sub = items.reduce((a, it) => a + Math.round(Number(it.line_total ?? Number(it.qty) * Number(it.unit_price)) * 100), 0);
  const v = type ? Math.round(Number(value || 0) * 100) : 0;
  const off = type === 'percent' ? Math.round((sub * v) / 10000) : v;
  return { subtotal: sub / 100, discount: off / 100, total: (sub - off) / 100 };
}

// "50/50" -> the stages of a payment with their amounts. The last one takes what the rounding left.
export const splitOk = (split) => /^[1-9]\d?(\/[1-9]\d?){1,5}$/.test(split || '') && split.split('/').reduce((a, x) => a + Number(x), 0) === 100;
export function stages(total, split) {
  if (!splitOk(split)) return [];
  const parts = split.split('/').map(Number);
  const cents = Math.round(Number(total) * 100);
  let left = cents;
  return parts.map((percent, i) => {
    const last = i === parts.length - 1;
    const c = last ? left : Math.round((cents * percent) / 100);
    left -= c;
    return { part: i + 1, percent, amount: c / 100,
      he: i === 0 ? 'מקדמה' : last ? 'יתרה' : `תשלום ${i + 1} מתוך ${parts.length}`,
      en: i === 0 ? 'Advance payment' : last ? 'Balance' : `Payment ${i + 1} of ${parts.length}` };
  });
}

// A quote paid in stages, against the invoices it already has (issued and not cancelled).
// The same rule as convert_quote_to_invoice: the first stage without an invoice is next, the last one missing takes what is left.
export function billingPlan(total, split, active = []) {
  const list = stages(total, split);
  let left = Math.round(Number(total) * 100) - active.reduce((a, x) => a + Math.round(Number(x.amount) * 100), 0);
  const missing = list.filter((s) => !active.some((x) => x.part === s.part));
  const rows = list.map((s) => {
    const invoice = active.find((x) => x.part === s.part);
    if (invoice) return { ...s, amount: Number(invoice.amount), invoice };
    const c = s === missing.at(-1) ? left : Math.min(Math.round(s.amount * 100), left);
    left -= c;
    return { ...s, amount: Math.max(0, c) / 100 };
  });
  const next = rows.find((r) => !r.invoice);
  return { rows, next: next && next.amount > 0 ? next : null };
}

// Dates in English are written with the month's name: 07.01 is July to some readers.
export function dateEn(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  return m ? `${Number(m[3])} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]} ${m[1]}` : '';
}
