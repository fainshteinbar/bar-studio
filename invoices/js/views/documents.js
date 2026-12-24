// All documents, newest first, filtered by kind or drafts, searchable by number or client.
import { listDocuments } from '../api.js';
import { e, m, d, chip, KIND, empty } from '../ui.js';

const FILTERS = [
  ['', 'הכול'], ['draft', 'טיוטות'], ['quote', 'הצעות'], ['invoice', 'חשבונות'], ['receipt', 'קבלות'], ['credit_note', 'זיכויים'],
];

// Shared row list (dashboard, client page, project page use it too).
// owed: what is still open and until when, instead of the full amount and the issue date.
// A quote paid in stages is not finished until every stage has its invoice.
const stagesLeft = (r) => { const all = r.kind === 'quote' && r.payment_split ? r.payment_split.split('/').length : 0; return r.invoices_issued > 0 && r.invoices_issued < all ? `<span class="chip chip-partially_paid">חויבו ${r.invoices_issued} מתוך ${all}</span>` : ''; };
export function docRows(rows, { owed = false } = {}) {
  return `<ul class="rows">${rows.map((r) => `
    <li><a class="row" href="#/doc/${e(r.id)}">
      <span class="row-main">
        <span class="row-title">${e(r.client_name)}</span>
        <span class="row-sub">${e(KIND[r.kind].short)}${r.number || r.replaces_number ? ` <bdi class="num">${e(r.number || r.replaces_number)}</bdi>` : ''}${r.revision > 1 ? ` · גרסה ${e(r.revision)}` : ''}${owed ? ` · לתשלום עד ${d(r.due_date)}` : r.issue_date ? ` · ${d(r.issue_date)}` : ''}${r.label_he ? ` · ${e(r.label_he)}` : ''}${r.parent_number ? ` · בגין <bdi class="num">${e(r.parent_number)}</bdi>` : ''}${r.is_overdue && !owed ? ' · <span class="warn">באיחור</span>' : ''}</span>
      </span>
      <span class="row-end">${m(owed ? r.balance : r.display_amount, r.currency)}${stagesLeft(r) || chip(r.kind, r.display_status)}</span>
    </a></li>`).join('')}</ul>`;
}

export default async function (el, [filter = '']) {
  const all = await listDocuments();
  el.innerHTML = `<div class="page">
    <header class="page-head">
      <p class="eyebrow">מסמכים</p>
      <h1 class="display page-title">כל המסמכים</h1>
      <div class="page-actions"><a class="pill pill-cyan" href="#/new">מסמך חדש</a></div>
    </header>
    <div class="toolbar">
      <nav class="chips" aria-label="סינון">${FILTERS.map(([v, label]) =>
        `<a class="filter${v === filter ? ' is-on' : ''}" href="#/docs${v ? `/${v}` : ''}"${v === filter ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
      <input class="search" type="search" placeholder="חיפוש לפי מספר או לקוח" aria-label="חיפוש">
    </div>
    <p class="sr-only" id="found" role="status"></p>
    <div id="list"></div>
  </div>`;
  const list = el.querySelector('#list');
  const search = el.querySelector('.search');
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const rows = all.filter((r) => (filter === 'draft' ? r.status === 'draft' : !filter || r.kind === filter))
      .filter((r) => !q || (r.number || '').toLowerCase().includes(q) || (r.client_name || '').toLowerCase().includes(q));
    list.innerHTML = rows.length ? docRows(rows) : empty(q ? 'לא נמצא מסמך' : 'אין כאן מסמכים עדיין');
  };
  search.addEventListener('input', () => { draw(); const k = list.querySelectorAll('.row').length; el.querySelector('#found').textContent = !k ? 'לא נמצא מסמך' : k === 1 ? 'נמצא מסמך אחד' : `נמצאו ${k} מסמכים`; });
  draw();
  el.querySelector('.filter.is-on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}
