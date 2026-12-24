// The document kit: one renderer for Invoice, Payment Receipt, Credit Note and Quote.
// Same parts for every kind (header, title, parties and dates, lines, totals, notes, legal footer),
// configured per kind. Used by print.html (PDF) and by the app's preview.
//
// Input: a documents row plus its lines. Issued documents carry `snapshot` (frozen at issue);
// for drafts the app builds the same shape from live settings and client data.
// Never prints anything that suggests an Israeli registered dealer: no VAT lines, no tax-invoice
// wording, no dealer or allocation numbers.
// Language: d.lang is 'he', 'en' or 'both'. Documents issued before languages existed are 'both' and look as they were sent.
import { money, date as dateNum, dateEn, qty, sequence, totals, stages, escapeHtml as e } from './format.js';

export const KINDS = {
  invoice: {
    he: 'חשבון לתשלום', en: 'Invoice',
    party: ['לכבוד', 'Billed to'],
    total: ['סה״כ לתשלום', 'Total due'],
  },
  receipt: {
    he: 'קבלה', en: 'Payment receipt',
    party: ['התקבל מאת', 'Received from'],
  },
  credit_note: {
    he: 'הודעת זיכוי', en: 'Credit note',
    party: ['לכבוד', 'Issued to'],
    total: ['סה״כ זיכוי', 'Total credit'],
  },
  quote: {
    he: 'הצעת מחיר', en: 'Quote',
    party: ['עבור', 'Prepared for'],
    total: ['סה״כ', 'Total'],
  },
};

export const METHODS = {
  bank_transfer: ['העברה בנקאית', 'Bank transfer'],
  cash: ['מזומן', 'Cash'],
  other: ['אחר', 'Other'],
};

// The language of the document being drawn. Rendering is synchronous, so one variable is enough.
let L = 'both';
export const LANGS = { he: 'עברית', en: 'English', both: 'שתי השפות' };
export const CURRENCY_LABEL = { ILS: ['שקל חדש', 'ILS'], USD: ['דולר אמריקאי', 'USD'], EUR: ['אירו', 'EUR'], THB: ['באט תאילנדי', 'THB'] };
const pick = (he, en) => (L === 'en' ? en || he : he || en);
// A text he wrote (note, label): the language of the document only. The other language never slips in.
const own = (he, en) => String((L === 'en' ? en : he) || '').trim();
const date = (v) => (L === 'en' ? dateEn(v) : dateNum(v));
// One language: one label. Both: Hebrew first, English second, smaller.
const label = (he, en, cls = '') => (L === 'both'
  ? `<span class="lbl ${cls}"><span class="lbl-he">${e(he)}</span><span class="lbl-en" lang="en" dir="ltr">${e(en)}</span></span>`
  : `<span class="lbl ${cls}"><span class="lbl-he">${e(L === 'en' ? en : he)}</span></span>`);
// A text written in two languages: one of them, or both.
const texts = (he, en) => [L !== 'en' && he ? `<p dir="auto">${e(he)}</p>` : '', L !== 'he' && en ? `<p class="${L === 'both' && he ? 'note-en' : ''}" lang="en" dir="ltr">${e(en)}</p>` : ''].join('');
// Numbers, dates and money: always an isolated LTR run inside the RTL page.
const n = (text, cls = '') => `<bdi class="num ${cls}" dir="ltr">${e(text)}</bdi>`;
const lines = (...xs) => xs.filter((x) => x && String(x).trim()).map((x) => `<span dir="auto">${e(x)}</span>`).join('');

// A document issued before the 2027 update keeps every caption the client received. New snapshots always carry this key.
const asIssued = (snapshot) => Boolean(snapshot) && !('terms_text_he' in snapshot);

function supplierBlock(s) {
  const he = L === 'he';
  const id = s.identifier && String(s.identifier.value || '').trim()
    ? `<span>${e(he ? 'מספר מזהה' : s.identifier.label || 'ID')}: ${e(s.identifier.value)}</span>` : '';
  return `<address class="supplier" ${he ? 'dir="rtl"' : 'dir="ltr" lang="en"'}>
    <strong>${e(he ? s.name_he || s.name : s.name)}</strong>
    ${s.trading_as ? `<span>${he ? `<bdi dir="ltr">${e(s.trading_as)}</bdi>` : `trading as ${e(s.trading_as)}`}</span>` : ''}
    ${lines(he ? s.address_he || s.address : s.address)}
    ${s.email ? `<span><bdi dir="ltr">${e(s.email)}</bdi></span>` : ''}
    ${s.phone ? `<span><bdi dir="ltr">${e(s.phone)}</bdi></span>` : ''}
    ${id}
  </address>`;
}

function clientBlock(c, kind) {
  const name = c.legal_name || c.display_name;
  return `<div class="cell cell-party">
    ${label(...KINDS[kind].party)}
    <p class="party-name" dir="auto">${e(name)}</p>
    <p class="party-lines">${lines(
      c.identifier && `${c.identifier}`,
      c.contact, c.address, c.email)}</p>
  </div>`;
}

function metaCells(d) {
  const cell = (he, en, value) => `<div class="cell">${label(he, en)}<p class="cell-value">${value}</p></div>`;
  const issue = cell('תאריך הנפקה', 'Issue date', d.issue_date ? n(date(d.issue_date)) : `<span class="muted">${pick('ייקבע בהנפקה', 'Set on issue')}</span>`);
  const currency = cell('מטבע', 'Currency', L === 'both' ? n(d.currency) : `<bdi>${e(pick(...(CURRENCY_LABEL[d.currency] || [d.currency, d.currency])))}</bdi>`);
  switch (d.kind) {
    case 'invoice':
      return issue + cell('לתשלום עד', 'Due date', d.due_date ? n(date(d.due_date)) : `<span class="muted">${pick('ייקבע בהנפקה', 'Set on issue')}</span>`) + currency;
    case 'quote':
      return issue + cell('בתוקף עד', 'Valid until', d.valid_until ? n(date(d.valid_until)) : `<span class="muted">${pick('ייקבע בהנפקה', 'Set on issue')}</span>`) + currency;
    case 'credit_note':
      return issue + cell('בגין חשבון', 'For invoice', n(d.snapshot?.parent?.number || '')) + currency;
    case 'receipt': {
      const m = METHODS[d.payment_method] || ['', ''];
      return issue
        + cell('תאריך קבלת התשלום', 'Payment received on', n(date(d.payment_date)))
        + `<div class="cell">${label('אמצעי תשלום', 'Payment method')}<p class="cell-value">${label(m[0], m[1], 'lbl-value')}</p></div>`;
    }
  }
  return '';
}

function itemsTable(d) {
  const rows = (d.items || []).map((it, i) => `
    <tr data-line="${it.src ?? i}">
      <td class="c-idx">${n(String(i + 1).padStart(2, '0'))}</td>
      <td class="c-desc">
        ${L === 'both' ? `${it.description_he ? `<span class="desc-he">${e(it.description_he)}</span>` : ''}
        ${it.description_en ? `<span class="desc-en" lang="en" dir="ltr">${e(it.description_en)}</span>` : ''}`
        : `<span class="desc-he" dir="auto">${e(pick(it.description_he, it.description_en))}</span>`}
      </td>
      <td class="c-num c-qty">${n(qty(it.qty))}</td>
      <td class="c-num">${n(money(it.unit_price, d.currency))}</td>
      <td class="c-num c-amount">${n(money(it.line_total ?? Number(it.qty) * Number(it.unit_price), d.currency))}</td>
    </tr>`).join('');
  // A long table runs over the page: its head repeats, and says which document this is.
  const run = (d.items || []).length > 10 && d.number ? `<tr class="run"><th colspan="5">${n(d.number)} · ${e(d.snapshot?.client?.legal_name || d.snapshot?.client?.display_name || '')}</th></tr>` : '';
  return `<table class="items">
    <thead>${run}<tr>
      <th class="c-idx"></th>
      <th class="c-desc">${label('תיאור', 'Description')}</th>
      <th class="c-num c-qty">${label('כמות', 'Qty')}</th>
      <th class="c-num">${label('מחיר יחידה', 'Unit price')}</th>
      <th class="c-num">${label('סכום', 'Amount')}</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function totalBlock(d) {
  const t = totals(d);
  const sum = d.amount ?? Math.max(0, t.total);
  const row = (he, en, value) => `<div class="ledger-row"><dt>${label(he, en)}</dt><dd>${n(value)}</dd></div>`;
  const pc = d.discount_type === 'percent' ? ` ${qty(d.discount_value)}%` : '';
  return `<div class="sum-block">${t.discount ? `<dl class="ledger before">${row('סכום לפני הנחה', 'Subtotal', money(t.subtotal, d.currency))}${row(`הנחה${pc}`, `Discount${pc}`, `-${money(t.discount, d.currency)}`)}</dl>` : ''}
  <section class="total${t.discount ? ' has-before' : ''}">
    ${label(...KINDS[d.kind].total, 'lbl-total')}
    <p class="total-amount display">${n(money(sum, d.currency))}</p>
  </section></div>`;
}

// A quote paid in stages: what is paid when.
function stagesBlock(d) {
  const list = stages(d.amount ?? totals(d).total, d.payment_split);
  return list.length ? `<section class="stages${list.length > 3 ? ' is-long' : ''}">${label('חלוקת התשלום', 'Payment stages')}<dl class="ledger">${list.map((s) =>
    `<div class="ledger-row"><dt>${label(`${s.he}, ${s.percent}%`, `${s.en}, ${s.percent}%`)}</dt><dd>${n(money(s.amount, d.currency))}</dd></div>`).join('')}</dl></section>` : '';
}

// Where to pay. On invoices only, right under the total.
function payBlock(d) {
  const s = d.snapshot || {};
  const he = L !== 'en' && s.payment_details_he, en = L !== 'he' && s.payment_details_en;
  return he || en ? `<section class="pay"><div class="pay-head">${label('פרטי תשלום', 'Payment details')}${d.number ? n(d.number) : ''}</div><div class="pay-in">${he ? `<p dir="rtl">${e(he).replace(/^([^:\n]*[א-ת][^:\n]*:[ \t]*)([^\nא-ת]+)$/gm, '$1<bdi dir="ltr">$2</bdi>')}</p>` : ''}${en ? `<p lang="en" dir="ltr">${e(en)}</p>` : ''}</div></section>` : '';
}

function receiptBlock(d) {
  const b = d.snapshot?.balance || {};
  const p = d.snapshot?.parent || {};
  const row = (he, en, value, cls = '') => `<div class="ledger-row ${cls}"><dt>${label(he, en)}</dt><dd>${n(money(value, d.currency))}</dd></div>`;
  const hasLabel = L === 'both' ? d.label_he || d.label_en : own(d.label_he, d.label_en);
  return `<section class="paid">
    <div class="paid-main">
      ${hasLabel && L !== 'both' ? `<p class="pill"><span dir="auto">${e(own(d.label_he, d.label_en))}</span></p>` : ''}
      ${hasLabel && L === 'both' ? `<p class="pill">${d.label_he ? `<span>${e(d.label_he)}</span>` : ''}${d.label_he && d.label_en ? '<span class="pill-sep" aria-hidden="true">·</span>' : ''}${d.label_en ? `<span lang="en" dir="ltr">${e(d.label_en)}</span>` : ''}</p>` : ''}
      ${label('התקבל', 'Received', 'lbl-total')}
      <p class="paid-amount display">${n(money(d.amount, d.currency))}</p>
      ${p.number ? `<p class="paid-ref">${label('בגין חשבון', 'For invoice', 'lbl-inline')} ${n(p.number)}${p.issue_date ? ` <span class="muted">·</span> ${n(date(p.issue_date))}` : ''}</p>` : ''}
    </div>
    <dl class="ledger">
      ${row('סכום החשבון', 'Invoice total', b.invoice_total)}
      ${Number(b.credited) > 0 ? row(asIssued(d.snapshot) ? 'זוכה' : 'סכום שזוכה', 'Credited', b.credited) : ''}
      ${row(...(asIssued(d.snapshot) ? ['שולם קודם', 'Paid before'] : ['שולם לפני כן', 'Paid before']), b.paid_before)}
      ${row('תשלום זה', 'This payment', b.paid_now ?? d.amount)}
      ${row('יתרה לתשלום', 'Balance due', b.open_after, 'is-strong')}
    </dl>
  </section>`;
}

function notesBlock(d) {
  const s = d.snapshot || {};
  const blocks = [];
  if (s.project?.description) {
    blocks.push(`<div class="note">${label('פרויקט', 'Project')}<p dir="auto">${e(s.project.description)}</p>${s.project.payment_terms && !d.payment_split && !d.part
      ? `<p class="note-sub">${label(...(asIssued(s) ? ['חלוקת תשלומים', 'Payment split'] : ['חלוקת התשלום', 'Payment stages']), 'lbl-inline')} ${n(s.project.payment_terms)}</p>` : ''}</div>`);
  }
  if (L === 'both' ? d.notes_he || d.notes_en : own(d.notes_he, d.notes_en)) {
    blocks.push(`<div class="note">${label('הערות', 'Notes')}${L === 'both' ? texts(d.notes_he, d.notes_en) : `<p dir="auto">${e(own(d.notes_he, d.notes_en))}</p>`}</div>`);
  }
  const termsHe = s.terms_text_he, termsEn = s.terms_text;
  if (L === 'he' ? termsHe : L === 'en' ? termsEn : termsHe || termsEn) {
    const [he, en] = d.kind === 'quote' ? ['תנאים', 'Terms'] : ['תנאי תשלום', 'Payment terms'];
    blocks.push(`<div class="note">${label(he, en)}${texts(termsHe, termsEn)}</div>`);
  }
  return blocks.length ? `<section class="notes">${blocks.join('')}</section>` : '';
}

function footText(s) {
  const he = L !== 'en' && s.footer_text_he && `<span dir="rtl" lang="he">${e(s.footer_text_he)}</span>`;
  const en = (L !== 'he' || !s.footer_text_he) && s.footer_text && `<span dir="ltr" lang="en">${e(s.footer_text)}</span>`;
  return he || en ? `<p class="foot-legal">${he || ''}${en || ''}</p>` : '<span></span>';
}

export function renderDocument(d, { assets = './assets/' } = {}) {
  L = d.lang in LANGS ? d.lang : 'both';
  const k = KINDS[d.kind];
  const s = d.snapshot || {};
  const draft = d.status !== 'issued';
  const seq = draft ? '' : sequence(d.number);
  return `<article class="doc doc-${d.kind}${draft ? ' is-draft' : ''} doc-lang-${L}" lang="${L === 'en' ? 'en' : 'he'}" dir="${L === 'en' ? 'ltr' : 'rtl'}">
  ${draft ? `<div class="watermark" aria-hidden="true">${L === 'he' ? 'טיוטה' : 'DRAFT'}</div>` : ''}
  <header class="head">
    <img class="logo" src="${e(assets)}img/bfain-logo-light-bg.svg" alt="bfain.studio" width="164" height="81">
    ${supplierBlock(s.supplier || {})}
  </header>

  <section class="title">
    <div class="title-text">
      ${L === 'both' ? `<p class="eyebrow" lang="en" dir="ltr">${e(k.en)}</p>` : ''}
      <h1 class="h1 display">${e(pick(k.he, k.en))}</h1>
      <p class="docno">${draft ? `<span class="draft-tag">${L === 'both' ? 'טיוטה · DRAFT' : pick('טיוטה', 'Draft')}</span>` : n(d.number)}${d.revision > 1 ? `<span class="docver">${e(pick(`גרסה ${d.revision}`, `Version ${d.revision}`))}</span>` : ''}</p>
      ${s.replaces?.issue_date ? `<p class="docrep">${pick(`מחליפה את גרסה ${s.replaces.revision} מיום`, `Replaces version ${s.replaces.revision} of`)} ${n(date(s.replaces.issue_date))}</p>` : ''}
    </div>
    <p class="seq display" aria-hidden="true">${draft ? '' : e(seq)}</p>
  </section>

  <section class="meta">
    ${clientBlock(s.client || {}, d.kind)}
    ${metaCells(d)}
  </section>

  ${d.kind === 'receipt' ? receiptBlock(d) : itemsTable(d) + totalBlock(d) + stagesBlock(d) + payBlock(d)}

  ${notesBlock(d)}

  <footer class="foot">
    ${footText(s)}
    <p class="foot-brand" lang="en" dir="ltr">bfain.studio<i class="dot" aria-hidden="true"></i></p>
  </footer>
</article>`;
}

export function documentTitle(d) {
  const k = KINDS[d.kind];
  return d.status === 'issued' ? `${d.number}${d.revision > 1 ? ` ${d.lang === 'en' ? 'version' : 'גרסה'} ${d.revision}` : ''} · bfain.studio` : `${d.lang === 'en' ? `${k.en} draft` : `${k.he} · טיוטה`} · bfain.studio`;
}
