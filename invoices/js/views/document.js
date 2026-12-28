// One document. A draft opens in the editor (draft.js); an issued document is read-only, with its actions:
// PDF, a new version of a quote, quote to invoice, receipt, credit note, duplicate.
import * as api from '../api.js';
import { mountPreview } from '../preview.js';
import { fieldError, e, m, d, n, chip, KIND, METHOD, options, toast, explainError, withBusy, openDialog, parseAmount, paymentParts, today } from '../ui.js';
import { docRows } from './documents.js';
import draftView from './draft.js';
import { sendDialog, logRows } from './send.js';
import { billingPlan, totals } from '../format.js';

const reload = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const printUrl = (id, print) => `print.html?id=${encodeURIComponent(id)}${print ? '&print=1' : ''}`;

export default async function (el, [id], query) {
  const [doc, items, settings, clients, projects] = await Promise.all([api.getDocument(id), api.getItems(id), api.getSettings(), api.listClients(), api.listProjects()]);
  const facts = doc.status === 'issued' ? issuedFacts(doc) : null;
  const one = (x) => (x ? api.getDocument(x).catch(() => null) : null);
  const [services, parent, parentBal, source, replaces] = await Promise.all([
    doc.status === 'draft' ? api.listServices() : [], one(doc.parent_id), doc.parent_id ? api.invoiceBalance(doc.parent_id) : null, one(doc.source_id), one(doc.replaces_id), facts]);
  const ctx = { doc, items, settings, clients, projects, parent, parentBal, source, replaces, services };
  return doc.status === 'issued' ? issuedView(el, { ...ctx, facts: await facts }) : draftView(el, ctx, query, reload);
}

// ================= Issued: read-only =================
const issuedFacts = (doc) => {
  const isQuote = doc.kind === 'quote';
  const isInvoice = doc.kind === 'invoice';
  return Promise.all([
    api.listMessages(doc.id), isQuote ? api.quoteInvoices(doc.id) : { active: [], drafts: [] }, isInvoice ? api.invoiceBalance(doc.id) : null, isInvoice ? api.childDocuments(doc.id) : [], isQuote ? api.quoteStatus(doc.id) : null, isQuote ? api.nextVersion(doc.id) : null,
    doc.kind === 'receipt' ? api.receiptVoided(doc.id) : false]);
};

async function issuedView(el, { doc, items, parent, projects, clients, source, replaces, facts }) {
  const k = KIND[doc.kind];
  const client = doc.snapshot?.client || {};
  const isQuote = doc.kind === 'quote';
  const isInvoice = doc.kind === 'invoice';
  const [log, invoices, bal, children, quote, next, voided] = facts;
  const isReceipt = doc.kind === 'receipt';
  const status = bal?.invoice_status || quote?.quote_status || (voided ? 'cancelled' : 'issued');
  const open = bal ? Number(bal.balance) : 0;
  const editable = isQuote && status !== 'accepted' && status !== 'replaced';
  // A quote paid in stages: which invoice comes next. A cancelled invoice does not count.
  const { active, drafts } = invoices;
  const plan = isQuote && doc.payment_split ? billingPlan(doc.amount, doc.payment_split, active) : { rows: [], next: null };
  const staged = plan.rows.length > 0;
  const stage = status === 'replaced' ? null : plan.next;
  const convertText = stage ? `${active.length ? '' : 'הלקוח אישר: '}${stage.part === 1 ? 'חשבון מקדמה' : stage.part === plan.rows.length ? 'חשבון על היתרה' : `חשבון לתשלום ${stage.part}`}, ${m(stage.amount, doc.currency)}` : 'הלקוח אישר: להפוך לחשבון';
  const canConvert = staged ? Boolean(stage) : editable;
  const nextFirst = staged && active.length > 0 && canConvert;   // the deal is on: the next invoice is the main thing
  const late = Boolean(bal?.is_overdue);                         // the reminder is the main thing
  const off = totals({ ...doc, items }).discount;
  const btn = (id2, cls, text) => `<button class="${cls}" type="button" id="${id2}">${text}</button>`;
  const text = (it) => (doc.lang === 'en' ? it.description_en || it.description_he : it.description_he || it.description_en);

  el.innerHTML = `<div class="page page-wide">
    <header class="page-head">
      <p class="eyebrow">${e(k.he)} <bdi class="num">${e(doc.number)}</bdi>${doc.revision > 1 ? ` · גרסה ${n(doc.revision)}` : ''}</p>
      <h1 class="display page-title" dir="auto">${e(client.legal_name || client.display_name || '')}</h1>
      <p class="page-sub"><strong class="page-amount">${m(doc.amount, doc.currency)}</strong> ${staged && active.length ? `<span class="chip chip-partially_paid">חויבו ${active.length} מתוך ${plan.rows.length}</span>` : `${chip(doc.kind, status)}${late ? ' <span class="chip chip-overdue">באיחור</span>' : ''}`} <span>${d(doc.issue_date)}</span></p>
      ${editable && next?.status === 'draft' ? `<p class="notice">גרסה ${n(next.revision)} מחכה בטיוטה ועוד לא נשלחה. <a href="#/doc/${e(next.id)}">להמשך העריכה</a></p>` : ''}
      ${status === 'replaced' ? `<p class="notice">יש גרסה חדשה יותר להצעה הזו. <a href="#/doc/${e(quote.replaced_by_id)}">מעבר לגרסה החדשה</a></p>` : ''}
      ${voided ? '<p class="notice">הקבלה הזאת בוטלה ולא נספרת. אם שלחת אותה ללקוח, כדאי לכתוב לו שהיא הייתה בטעות.</p>' : ''}
      ${status === 'accepted' && !staged ? `<p class="notice">ההצעה כבר הפכה לחשבון ${n(quote.invoice_number)}, ולכן אי אפשר לשנות אותה.</p>` : ''}
    </header>
    <div class="doc-layout">
      <aside class="doc-side">
        <div class="side-actions">
          ${nextFirst ? btn('convert', 'pill pill-cyan is-wide', convertText) : ''}
          ${late ? btn('remind', 'pill pill-cyan is-wide', 'תזכורת לתשלום') : ''}
          ${status === 'replaced' || voided ? '' : btn('send', nextFirst || late ? 'pill pill-ink' : 'pill pill-cyan', 'שליחה ללקוח')}
          ${voided ? '' : `<a class="pill pill-ink" href="${printUrl(doc.id, true)}" target="_blank" rel="noopener">שמירה כ־PDF</a>`}
          ${canConvert && !nextFirst ? btn('convert', 'pill pill-ghost', convertText) : ''}
          ${editable ? btn('edit', 'pill pill-ghost', 'עריכת ההצעה') : ''}
          ${isInvoice && open > 0 && status !== 'cancelled' ? btn('receipt', `pill pill-ghost${late ? '' : ' is-half'}`, 'קבלה על תשלום') + (late ? '' : btn('remind', 'pill pill-ghost is-half', 'תזכורת לתשלום')) : ''}
          ${isInvoice && status !== 'cancelled' ? btn('credit', 'pill pill-ghost', 'ביטול או תיקון (הודעת זיכוי)') : ''}
          ${isReceipt && !voided ? btn('void', 'pill pill-ghost', 'ביטול הקבלה') : ''}
          ${btn('duplicate', 'pill pill-ghost', 'שכפול למסמך חדש')}
        </div>
        ${source?.number ? `<p class="side-note" id="from">${source.kind === 'quote' ? 'מתוך הצעה' : 'עותק של חשבון'} <a href="#/doc/${e(source.id)}">${n(source.number)}</a></p>` : ''}
        ${staged ? `<dl class="facts" id="plan"><div class="facts-head"><dt>תשלומים</dt></div>${plan.rows.map((s) => { const inv = s.invoice || drafts.find((x) => x.part === s.part); return `<div><dt>${e(s.he)}, ${n(`${s.percent}%`)}${inv ? `<br><a href="#/doc/${e(inv.id)}">${inv.number ? n(inv.number) : 'טיוטת חשבון'}</a> ${chip('invoice', inv.balance?.invoice_status || 'draft')}` : ''}</dt><dd>${m(s.amount, doc.currency)}</dd></div>`; }).join('')}</dl>` : ''}
        ${bal ? `<dl class="facts">
          <div class="is-strong"><dt>${open < 0 ? 'להחזיר ללקוח' : 'נשאר לתשלום'}</dt><dd>${m(Math.abs(open), doc.currency)}</dd></div>
          <div><dt>סכום החשבון</dt><dd>${m(bal.amount, doc.currency)}</dd></div>
          <div><dt>שולם</dt><dd>${m(bal.paid, doc.currency)}</dd></div>
          ${Number(bal.credited) ? `<div><dt>זוכה</dt><dd>${m(bal.credited, doc.currency)}</dd></div>` : ''}
          ${doc.due_date ? `<div><dt>לתשלום עד</dt><dd>${d(doc.due_date)}${bal.is_overdue ? ' <span class="warn">באיחור</span>' : ''}</dd></div>` : ''}
        </dl>` : ''}
        ${items.length ? `<dl class="facts facts-lines"><div class="facts-head"><dt>פירוט</dt></div>${items.map((it) => `<div><dt dir="auto"${doc.lang === 'en' && it.description_en || !it.description_he ? ' lang="en"' : ''}>${e(text(it))}</dt><dd>${m(it.line_total, doc.currency)}</dd></div>`).join('')}${off ? `<div><dt>הנחה</dt><dd>${m(-off, doc.currency)}</dd></div>` : ''}</dl>` : ''}
        <div id="log">${logRows(log, (at) => new Date(at).toLocaleDateString('en-GB').replaceAll('/', '.'))}</div>
        ${quote ? `<dl class="facts"><div><dt>בתוקף עד</dt><dd>${d(quote.valid_until)}</dd></div></dl>` : ''}
        ${replaces ? `<p class="side-note">מחליפה את <a href="#/doc/${e(replaces.id)}">גרסה ${n(replaces.revision)}</a> מיום ${d(replaces.issue_date)}.</p>` : ''}
        ${parent ? `<p class="side-note">בגין <a href="#/doc/${e(parent.id)}">${n(parent.number)}</a></p>` : ''}
        ${editable ? '<p class="side-note muted">עריכה פותחת גרסה חדשה. מה שכבר שלחת נשאר שמור.</p>' : ''}
        ${isReceipt && !voided ? '<p class="side-note muted">קבלה שהונפקה נעולה. אם הסכום לא נכון או שהכסף לא הגיע, מבטלים אותה ומוציאים חדשה מהחשבון.</p>' : ''}
        ${isInvoice ? `<p class="side-note muted">חשבון שהונפק נעול. מתקנים אותו בהודעת זיכוי.</p>
          <div class="side-children"><h2>קבלות וזיכויים</h2>${children.length ? docRows(children) : '<p class="muted">אין עדיין קבלות או זיכויים.</p>'}</div>` : ''}
      </aside>
      <div class="doc-preview" id="preview"></div>
    </div>
  </div>`;

  const edit = async (line = 0) => { const v = await api.reviseQuote(doc.id); location.hash = `#/doc/${v.id}?edit=1&line=${line}`; };

  const preview = mountPreview(el.querySelector('#preview'), editable ? { onPick: (i) => edit(i).catch((err) => toast(explainError(err), { error: true })) } : {});
  preview.update({ ...doc, items });

  const act = (sel, label, fn) => el.querySelector(sel)?.addEventListener('click', (ev) => withBusy(ev.currentTarget, label, async () => {
    try { await fn(); } catch (err) { toast(explainError(err), { error: true }); }
  }));
  act('#edit', 'פותח', () => edit());
  act('#duplicate', 'משכפל', async () => { const c = await api.duplicateDocument(doc.id); location.hash = `#/doc/${c.id}`; });
  act('#convert', 'ממיר', async () => { const c = await api.convertQuote(doc.id); location.hash = `#/doc/${c.id}`; });
  act('#credit', 'יוצר', async () => { const c = await api.createCreditNote(doc); location.hash = `#/doc/${c.id}`; });
  el.querySelector('#void')?.addEventListener('click', () => openDialog({
    title: 'לבטל את הקבלה?',
    body: `<p>קבלה ${n(doc.number)} על ${m(doc.amount, doc.currency)} תפסיק להיספר, והסכום יחזור להיות פתוח בחשבון. אי אפשר להחזיר אותה אחר כך.</p><p class="dialog-error" role="alert" hidden></p>`,
    actions: [
      { label: 'לא לבטל', kind: 'ghost', value: '' },
      { label: 'ביטול הקבלה', kind: 'primary', onClick: (dlg, b) => withBusy(b, 'מבטל', async () => {
        try { await api.voidReceipt(doc.id); reload(); return doc.id; } catch (err) { const p = dlg.querySelector('.dialog-error'); p.hidden = false; p.textContent = explainError(err); return undefined; }
      }) },
    ],
  }));
  const send = (purpose) => sendDialog(doc, { purpose, status, balance: bal ? open : undefined, client: clients.find((c) => c.id === doc.client_id), log, pdfUrl: printUrl(doc.id, true),
    onLogged: () => { const box = el.querySelector('#log'); if (box) box.innerHTML = logRows(log, (at) => new Date(at).toLocaleDateString('en-GB').replaceAll('/', '.')); } });
  el.querySelector('#send')?.addEventListener('click', () => send('send'));
  el.querySelector('#remind')?.addEventListener('click', () => send('reminder'));
  el.querySelector('#receipt')?.addEventListener('click', () => receiptDialog(doc, bal, projects));
  return () => preview.destroy();
}

// One click from an invoice: amount (suggested from the payment terms), method, the date the money arrived.
async function receiptDialog(invoice, bal, projects) {
  const project = projects.find((p) => p.id === invoice.project_id);
  const parts = invoice.part ? null : paymentParts(project?.payment_terms);   // a stage is paid whole
  const balance = Number(bal.balance);
  const suggested = parts ? Math.min(balance, Math.round((Number(invoice.amount) / parts) * 100) / 100) : balance;
  await openDialog({
    title: 'קבלה על תשלום',
    body: `<p class="muted">בגין <bdi class="num">${e(invoice.number)}</bdi> · יתרה פתוחה ${m(balance, invoice.currency)}</p>
      <div class="form">
        <div class="field"><label for="r-amount">סכום שהתקבל (${e(invoice.currency)})</label>
          <input id="r-amount" inputmode="decimal" dir="ltr" value="${suggested.toFixed(2)}"></div>
        <div class="field"><label for="r-method">אמצעי תשלום</label>
          <select id="r-method">${options(Object.entries(METHOD), 'bank_transfer')}</select></div>
        <div class="field"><label for="r-date">תאריך קבלת התשלום</label>
          <input id="r-date" type="date" value="${today()}" dir="ltr"></div>
        <div class="field-row">
          ${invoice.lang !== 'en' ? '<div class="field"><label for="r-he">תווית <span class="muted">(לא חובה)</span></label><input id="r-he" placeholder="תוצע לפי תנאי התשלום"></div>' : ''}
          ${invoice.lang !== 'he' ? '<div class="field"><label for="r-en">תווית באנגלית <span class="muted">(לא חובה)</span></label><input id="r-en" dir="ltr" lang="en"></div>' : ''}
        </div>
        <p class="dialog-error" role="alert" hidden></p>
      </div>`,
    actions: [
      { label: 'ביטול', kind: 'ghost', value: '' },
      { label: 'יצירת טיוטת קבלה', kind: 'primary', onClick: (dlg, btn) => withBusy(btn, 'יוצר', async () => {
        const err = dlg.querySelector('.dialog-error');
        const amount = parseAmount(dlg.querySelector('#r-amount').value);
        const paymentDate = dlg.querySelector('#r-date').value;
        if (!(amount > 0)) { fieldError(dlg.querySelector('#r-amount'), 'סכום חייב להיות גדול מאפס.', err); return undefined; }
        if (!paymentDate) { fieldError(dlg.querySelector('#r-date'), 'חסר תאריך קבלת התשלום.', err); return undefined; }
        try {
          const r = await api.createReceipt(invoice.id, { amount, method: dlg.querySelector('#r-method').value, paymentDate,
            labelHe: dlg.querySelector('#r-he')?.value.trim(), labelEn: dlg.querySelector('#r-en')?.value.trim() });
          location.hash = `#/doc/${r.id}`;
          return r.id;
        } catch (e2) { err.hidden = false; err.textContent = explainError(e2); return undefined; }
      }) },
    ],
  });
}
