// Shared UI pieces: labels, small formatters, dialogs, toasts, the busy-button lock.
import { money, date, escapeHtml as e } from './format.js';

export { e, money, date };

export const KIND = {
  invoice: { he: 'חשבון לתשלום', short: 'חשבון', en: 'Invoice' },
  receipt: { he: 'קבלה', short: 'קבלה', en: 'Payment receipt' },
  credit_note: { he: 'הודעת זיכוי', short: 'זיכוי', en: 'Credit note' },
  quote: { he: 'הצעת מחיר', short: 'הצעה', en: 'Quote' },
};

export const METHOD = { bank_transfer: 'העברה בנקאית', cash: 'מזומן', other: 'אחר' };
export const CURRENCIES = ['ILS', 'USD', 'EUR', 'THB'];

// Status of a row from v_documents_recent (display_status) or a derived invoice/quote status.
export function statusLabel(kind, status) {
  if (status === 'draft') return 'טיוטה';
  if (kind === 'quote') return { open: 'פתוחה', accepted: 'הפכה לחשבון', expired: 'פג תוקף', replaced: 'הוחלפה' }[status] || 'הונפקה';
  if (kind !== 'invoice') return status === 'cancelled' ? 'בוטלה' : 'הונפקה';
  return { open: 'פתוח', partially_paid: 'שולם חלקית', paid: 'שולם', cancelled: 'בוטל', issued: 'הונפק' }[status] || status;
}
export const chip = (kind, status) => `<span class="chip chip-${e(status)}">${e(statusLabel(kind, status))}</span>`;

// Numbers, dates and money inside RTL text.
export const n = (text) => `<bdi class="num">${e(text)}</bdi>`;
export const m = (value, currency) => n(money(value, currency));
// "מסמך אחד", "3 מסמכים"
export const count = (k, one, many) => (Number(k) === 1 ? one : `${n(k)} ${many}`);
export const d = (value) => (value ? n(date(value)) : '');

// Today on this device, as YYYY-MM-DD.
export const today = () => new Date().toLocaleDateString('en-CA');

// "2,000.50" / "2000,5" / "₪ 2000" -> 2000.5; '' -> null; garbage -> NaN
export function parseAmount(text) {
  const s = String(text ?? '').replace(/[^\d.,-]/g, '').trim();
  if (!s) return null;
  const normalized = /,\d{1,2}$/.test(s) && !s.includes('.') ? s.replace(',', '.') : s.replace(/,/g, '');
  const v = Number(normalized);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : NaN;
}

// "50/50" -> 2, "30/30/40" -> 3 (same rule as app.payment_parts in the database)
export function paymentParts(terms) {
  return /^\s*\d+(\.\d+)?\s*%?(\s*\/\s*\d+(\.\d+)?\s*%?)+\s*$/.test(terms || '') ? terms.split('/').length : null;
}

// ---- Toasts ----
let toastRoot;
export function toast(message, { error = false } = {}) {
  if (!toastRoot) {
    toastRoot = document.createElement('div');
    toastRoot.className = 'toasts';
    toastRoot.setAttribute('aria-live', 'polite');
    toastRoot.popover = 'manual';
  }
  // An open dialog hides the rest of the page from screen readers, so the message lives inside it.
  const home = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  if (toastRoot.parentNode !== home) home.append(toastRoot);
  // The top layer again, so a message is never hidden behind an open dialog.
  try { if (toastRoot.matches(':popover-open')) toastRoot.hidePopover(); toastRoot.showPopover(); } catch { /* older browser: it stays on the page */ }
  const t = document.createElement('div');
  t.className = `toast${error ? ' is-error' : ''}`;
  t.setAttribute('role', error ? 'alert' : 'status');
  t.textContent = message;
  toastRoot.append(t);
  while (toastRoot.children.length > 2) toastRoot.firstElementChild.remove();   // at most two at a time
  setTimeout(() => t.classList.add('is-out'), error ? 6000 : 3200);
  setTimeout(() => t.remove(), error ? 6600 : 3800);
}

// What is wrong, next to the field, read with the field, until it is changed. In a dialog the text has its own line (box).
let fieldNo = 0;
export function fieldError(field, text, box) {
  let p = box || field.closest('.field')?.querySelector('.field-err');
  if (!p) {
    p = document.createElement('p');
    p.className = 'field-err';
    p.setAttribute('role', 'alert');
    (field.closest('.field') || field.parentNode).append(p);
  }
  p.id ||= `field-err-${fieldNo += 1}`;
  p.hidden = false;
  p.textContent = text;
  const ids = (field.getAttribute('aria-describedby') || '').split(' ').filter(Boolean);
  if (!ids.includes(p.id)) field.setAttribute('aria-describedby', [...ids, p.id].join(' '));
  field.setAttribute('aria-invalid', 'true');
  field.focus();
  const clear = () => { p.hidden = true; field.removeAttribute('aria-invalid'); field.removeEventListener('input', clear); field.removeEventListener('change', clear); };
  field.addEventListener('input', clear);
  field.addEventListener('change', clear);
}

// ---- Errors from Supabase / Postgres, explained in Hebrew ----
// The database answers in English; only these sentences reach the screen. The original goes to the console.
const LEADS = {
  locked: 'המסמך כבר הונפק, ולכן הוא נעול.',
  date_order: 'תאריך ההנפקה מוקדם מהמותר. בחר תאריך מאוחר יותר.',
  balance: 'הסכום גבוה מהיתרה הפתוחה.',
  validation: 'חסר משהו כדי להמשיך. בדוק שיש לפחות שורה אחת עם מחיר.',
  forbidden: 'אין הרשאה. נסה להיכנס מחדש.',
  lang_missing: 'חסר תיאור בשפת המסמך באחת השורות.',
  discount: 'ההנחה לא יכולה להיות כל הסכום או יותר.',
  quote_accepted: 'ההצעה הזו כבר הפכה לחשבון.',
  quote_currency: 'המטבע של החשבון חייב להיות המטבע של ההצעה.',
  quote_replaced: 'יש להצעה הזו גרסה חדשה יותר.',
  stale: 'הטיוטה השתנתה בחלון אחר. רענן את הדף כדי לראות את הגרסה האחרונה.',
};
export const isOffline = (err) => /fetch|network|Load failed/i.test(err?.message || '');
export function explainError(err) {
  if (err) console.warn(err.code || '', err.message || err);
  if (err?.code === '23503') return 'אי אפשר למחוק: יש מסמכים או פרויקטים שקשורים לזה.';
  if (err?.code === '42501') return LEADS.forbidden;
  if (isOffline(err)) return 'אין חיבור לשרת כרגע. בדוק את האינטרנט ונסה שוב.';
  if (err?.hint === 'balance') {
    const open = /(?:open balance |\()(-?\d+(?:\.\d+)?)/.exec(err.message || '');
    if (open) return `הסכום גבוה ממה שנשאר פתוח: ${Number(open[1]).toLocaleString('en-US')}.`;
  }
  return LEADS[err?.hint] || 'משהו השתבש. נסה שוב.';
}

// ---- Busy lock: a button that sends a request is disabled from the first click until the answer ----
// (aria-disabled, not disabled: a disabled button would throw the keyboard focus to the top of the page)
export async function withBusy(button, busyLabel, fn) {
  if (!button || button.getAttribute('aria-disabled') === 'true') return undefined;
  const original = button.innerHTML;
  button.setAttribute('aria-disabled', 'true');
  button.style.minInlineSize = `${button.offsetWidth}px`;   // the row does not jump while it works
  button.setAttribute('aria-busy', 'true');
  button.innerHTML = `<span class="spinner" aria-hidden="true"></span>${e(busyLabel)}`;
  try {
    return await fn();
  } finally {
    if (button.isConnected) {
      button.removeAttribute('aria-disabled');
      button.removeAttribute('aria-busy');
      button.style.minInlineSize = '';
      button.innerHTML = original;
    }
  }
}

// ---- Dialog ----
// openDialog({ title, body (html), actions: [{ label, kind: 'primary'|'ghost'|'danger', value, onClick(dialog, button) }] })
// Resolves with the value of the action that closed it, or null on Escape / backdrop.
let dialogNo = 0;
export function openDialog({ title, body, actions = [], wide = false, focus = true }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = `dialog${wide ? ' dialog-wide' : ''}`;
    const opener = document.activeElement;
    const titleId = `dialog-title-${dialogNo += 1}`;
    dlg.setAttribute('aria-labelledby', titleId);
    dlg.innerHTML = `<form method="dialog" class="dialog-in">
      <h2 class="dialog-title" id="${titleId}">${e(title)}</h2>
      <div class="dialog-body">${body}</div>
      <div class="dialog-actions">${actions.map((a, i) =>
        `<button type="${a.onClick ? 'button' : 'submit'}" class="pill ${a.kind === 'primary' ? 'pill-cyan' : a.kind === 'danger' ? 'pill-danger' : 'pill-ghost'}" data-i="${i}" value="${e(a.value ?? '')}">${e(a.label)}</button>`).join('')}</div>
    </form>`;
    document.body.append(dlg);
    let result = null;
    dlg.addEventListener('click', async (ev) => {
      if (ev.target === dlg) { dlg.close(); return; }
      const btn = ev.target.closest('button[data-i]');
      if (!btn) return;
      const a = actions[Number(btn.dataset.i)];
      if (a.onClick) {
        ev.preventDefault();
        const r = await a.onClick(dlg, btn);
        if (r !== undefined) { result = r; dlg.close(); }
      } else {
        result = a.value ?? null;
      }
    });
    // Enter in a field does what the main button does; it never closes the dialog and loses what was typed.
    dlg.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || ev.isComposing || !ev.target.matches('input, select')) return;
      ev.preventDefault();
      dlg.querySelector('.dialog-actions .pill-cyan')?.click();
    });
    dlg.addEventListener('close', () => {
      if (toastRoot && dlg.contains(toastRoot)) { document.body.append(toastRoot); try { toastRoot.showPopover(); } catch { /* stays on the page */ } }
      setTimeout(() => dlg.remove(), 160); if (opener?.isConnected) opener.focus({ preventScroll: true }); resolve(result); });
    dlg.showModal();
    if (focus) dlg.querySelector('input, select, textarea')?.focus();
  });
}

export async function confirmDialog(title, bodyHtml, okLabel = 'אישור', { danger = false } = {}) {
  const v = await openDialog({ title, body: bodyHtml, actions: [
    { label: 'ביטול', kind: 'ghost', value: '' },
    { label: okLabel, kind: danger ? 'danger' : 'primary', value: 'ok' },
  ] });
  return v === 'ok';
}

// ---- Downloads ----
export function download(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// Options for a <select>
export const options = (list, selected) => list.map(([v, label]) =>
  `<option value="${e(v)}"${String(v) === String(selected ?? '') ? ' selected' : ''}>${e(label)}</option>`).join('');

// Empty state block
export const empty = (title, text = '', action = '') =>
  `<div class="empty"><p class="empty-title">${e(title)}</p>${text ? `<p class="muted">${e(text)}</p>` : ''}${action}</div>`;

// Unsaved-changes guard, read by the router before leaving a screen.
export const guard = { dirty: false, flush: null, kept: false };
