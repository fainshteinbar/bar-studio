// New document: what, and for whom. Everything else is filled in the draft itself.
// Receipts and credit notes are created from an issued invoice, on the invoice's page.
import { listClients, listProjects, createDraft, getSettings } from '../api.js';
import { splitOk } from '../format.js';
import { e, options, explainError, toast, withBusy, empty } from '../ui.js';

export default async function (el, _params, query) {
  const [clients, projects, settings] = await Promise.all([listClients(), listProjects(), getSettings()]);
  const active = clients.filter((c) => !c.archived_at);
  if (!active.length) {
    el.innerHTML = `<div class="page"><header class="page-head"><p class="eyebrow">מסמך חדש</p><h1 class="display page-title">קודם לקוח</h1></header>
      ${empty('עוד אין לקוחות', 'כל מסמך שייך ללקוח. הוסף לקוח וחזור לכאן.', `<a class="pill pill-cyan" href="#/clients/new?then=new&kind=${query.get('kind') === 'invoice' ? 'invoice' : 'quote'}">לקוח חדש</a>`)}</div>`;
    return;
  }
  const pre = projects.find((p) => p.id === query.get('project'));
  const kind = query.get('kind') === 'invoice' || (pre && query.get('kind') !== 'quote') ? 'invoice' : 'quote';
  const clientId = pre?.client_id || query.get('client') || (active.length === 1 ? active[0].id : '');

  el.innerHTML = `<div class="page page-narrow">
    <header class="page-head"><h1 class="display page-title">מסמך חדש</h1></header>
    <form class="form" id="new-form" novalidate>
      <fieldset class="segmented"><legend class="sr-only">סוג המסמך</legend>
        <label><input type="radio" name="kind" value="quote"${kind === 'quote' ? ' checked' : ''}><span>הצעת מחיר</span></label>
        <label><input type="radio" name="kind" value="invoice"${kind === 'invoice' ? ' checked' : ''}><span>חשבון לתשלום</span></label>
      </fieldset>
      <div class="field"><label for="client">לקוח</label>
        <select id="client" name="client" required aria-describedby="client-err"><option value="">בחירת לקוח</option>${options(active.map((c) => [c.id, c.display_name]), clientId)}</select>
        <p class="field-err" id="client-err" role="alert" hidden>בחר לקוח כדי להמשיך.</p></div>
      ${pre ? `<p class="hint">הפירוט יתמלא מהפרויקט: ${e(pre.description)}</p>` : ''}
      <div class="form-actions"><button class="pill pill-cyan" type="submit" id="create">המשך</button><a class="linklike" id="new-client" href="#/clients/new?then=new&kind=${kind}">לקוח חדש</a></div>
      <p class="hint">קבלה והודעת זיכוי יוצרים מתוך חשבון שהונפק.</p>
    </form>
  </div>`;

  const form = el.querySelector('#new-form');
  const err = el.querySelector('#client-err');
  form.querySelector('.segmented').addEventListener('change', () => { el.querySelector('#new-client').href = `#/clients/new?then=new&kind=${form.kind.value}`; });
  form.client.addEventListener('change', () => { err.hidden = true; form.client.removeAttribute('aria-invalid'); });
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (!form.client.value) { err.hidden = false; form.client.setAttribute('aria-invalid', 'true'); form.client.focus(); return; }
    withBusy(el.querySelector('#create'), 'פותח', async () => {
      const lang = clients.find((c) => c.id === form.client.value)?.lang || 'he';
      const split = String(pre?.payment_terms || '').replace(/[\s%]/g, '');
      const fields = {
        kind: form.kind.value, client_id: form.client.value, project_id: pre?.client_id === form.client.value ? pre.id : null,
        currency: pre?.currency || settings.default_currency, lang,
        payment_split: form.kind.value === 'quote' && pre?.client_id === form.client.value && splitOk(split) ? split : null,
        notes_he: settings.notes_default_he || null, notes_en: settings.notes_default_en || null,
      };
      const items = fields.project_id ? [{ [lang === 'en' ? 'description_en' : 'description_he']: pre.description, qty: 1, unit_price: Number(pre.total || 0) }] : [];
      try {
        const doc = await createDraft(fields, items);
        location.hash = `#/doc/${doc.id}`;
      } catch (e2) { toast(explainError(e2), { error: true }); }
    });
  });
}
