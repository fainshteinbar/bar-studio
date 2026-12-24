// The draft editor: client and language, lines, total, everything else folded. Saves by itself while you type.
// What could not be sent (no connection, a line half written) waits on this device and comes back when the draft opens.
import * as api from '../api.js';
import { mountPreview } from '../preview.js';
import { liveSnapshot } from '../snapshot.js';
import { money, date as fmtDate, qty as fmtQty } from '../format.js';
import { e, m, n, chip, KIND, METHOD, CURRENCIES, options, toast, explainError, isOffline, withBusy, openDialog, confirmDialog, parseAmount, guard } from '../ui.js';

const LOCAL = 'bfain-draft:';
const LANG = [['he', 'עברית'], ['en', 'English'], ['both', 'שתיהן']];
const local = {
  get(id) { try { return JSON.parse(localStorage.getItem(LOCAL + id)); } catch { return null; } },
  set(id, v) { try { localStorage.setItem(LOCAL + id, JSON.stringify(v)); } catch {} },
  drop(id) { try { localStorage.removeItem(LOCAL + id); } catch {} },
};
export const dropLocalDrafts = () => { try { Object.keys(localStorage).filter((k) => k.startsWith(LOCAL)).forEach((k) => localStorage.removeItem(k)); } catch {} };

const newLine = () => ({ id: crypto.randomUUID(), description_he: '', description_en: '', qty: '1', unit_price: '' });
const price = (v) => (v === null || v === undefined || v === '' ? '' : Number(v).toFixed(2));

export default async function draftView(el, { doc, items, settings, clients, projects, parent, parentBal, source, replaces }, query, reload) {
  const k = KIND[doc.kind];
  const isReceipt = doc.kind === 'receipt';
  const pickable = doc.kind === 'invoice' || doc.kind === 'quote';
  const isVersion = doc.revision > 1;
  const issueLabel = isVersion ? `שמירת גרסה ${doc.revision}` : 'הנפקה';

  const fromServer = (d, its) => ({
    client_id: d.client_id, project_id: d.project_id || '', currency: d.currency, lang: d.lang || 'he',
    issue_date: d.issue_date || '', due_date: d.due_date || '', valid_until: d.valid_until || '',
    notes_he: d.notes_he || '', notes_en: d.notes_en || '',
    amount: price(d.amount), payment_method: d.payment_method || 'bank_transfer', payment_date: d.payment_date || '',
    label_he: d.label_he || '', label_en: d.label_en || '',
    items: its.map((it) => ({ id: it.id, description_he: it.description_he || '', description_en: it.description_en || '', qty: fmtQty(it.qty), unit_price: price(it.unit_price) })),
  });
  let state = fromServer(doc, items);
  let updatedAt = doc.updated_at;
  let restored = false;
  const kept = local.get(doc.id);
  if (kept?.state) {
    // Escape decides nothing: the question comes back until one of the two is chosen.
    let choice = kept.base === updatedAt ? 'mine' : null;
    while (!choice) {
      choice = await openDialog({ title: 'יש שתי גרסאות לטיוטה',
        body: '<p>במכשיר הזה יש שינויים שעוד לא נשמרו, ובינתיים הטיוטה נערכה בחלון אחר.</p>',
        actions: [{ label: 'למחוק את השינויים שלי', kind: 'ghost', value: 'theirs' }, { label: 'להשתמש בשינויים שלי', kind: 'primary', value: 'mine' }] });
      if (!el.isConnected || !location.hash.includes(doc.id)) return undefined;
    }
    if (choice === 'mine') { state = { ...state, ...kept.state }; restored = true; } else local.drop(doc.id);
  }
  if (!isReceipt && !state.items.length) state.items.push(newLine());

  const lineTotal = (it) => { const q = parseAmount(it.qty); const p = parseAmount(it.unit_price); return (q > 0 && p >= 0) ? Math.round(q * p * 100) / 100 : 0; };
  const sum = () => (isReceipt ? Number(parseAmount(state.amount) || 0) : state.items.reduce((a, it) => a + lineTotal(it), 0));
  const clientName = (cid) => clients.find((c) => c.id === cid)?.display_name || '';
  const he = () => state.lang !== 'en';
  const en = () => state.lang !== 'he';

  el.innerHTML = `<div class="page page-wide">
    <header class="page-head">
      <p class="eyebrow">${e(k.he)}</p>
      <h1 class="display page-title" id="title"></h1>
      <p class="page-sub">${chip(doc.kind, 'draft')} <span>${isVersion && replaces
        ? `גרסה ${n(doc.revision)} של ${n(replaces.number)}. הלקוח עדיין רואה את גרסה ${n(replaces.revision)}.`
        : 'המספר נקבע ברגע ההנפקה.'}</span></p>
      ${restored ? '<p class="notice" role="status">החזרתי שינויים שנשמרו במכשיר הזה.</p>' : ''}
    </header>
    <div class="doc-layout">
      <form class="form doc-form" id="draft" novalidate>
        <section class="card">
          ${pickable ? `<div class="field"><label for="f-client">לקוח</label>
              <select id="f-client" data-k="client_id">${options(clients.filter((c) => !c.archived_at || c.id === state.client_id).map((c) => [c.id, c.display_name]), state.client_id)}</select></div>`
          : `<p class="fixed">${e(clientName(state.client_id))}${parent ? ` · בגין <a href="#/doc/${e(parent.id)}">${n(parent.number || 'טיוטה')}</a>` : ''}</p>`}
          <fieldset class="seg"><legend>שפת המסמך</legend>
            ${LANG.map(([v, t]) => `<label><input type="radio" name="lang" data-k="lang" value="${v}"${state.lang === v ? ' checked' : ''}><span${v === 'en' ? ' lang="en"' : ''}>${t}</span></label>`).join('')}
          </fieldset>
          ${settings.supplier_address && !settings.supplier_address_he ? '<p class="hint" data-l="he">הכתובת שלך תופיע באנגלית. <a href="#/settings">להוסיף כתובת בעברית</a></p>' : ''}
        </section>

        ${isReceipt ? `<section class="card">
          <h2 class="card-title">התשלום</h2>
          ${parentBal ? `<p class="muted">יתרה פתוחה בחשבון: ${m(parentBal.balance, doc.currency)}</p>` : ''}
          <div class="field-row">
            <div class="field"><label for="f-amount">סכום שהתקבל (${e(doc.currency)})</label>
              <input id="f-amount" data-k="amount" data-money inputmode="decimal" dir="ltr" value="${e(state.amount)}"></div>
            <div class="field"><label for="f-method">אמצעי תשלום</label>
              <select id="f-method" data-k="payment_method">${options(Object.entries(METHOD), state.payment_method)}</select></div>
            <div class="field"><label for="f-paid">תאריך קבלת התשלום</label>
              <input id="f-paid" type="date" data-k="payment_date" value="${e(state.payment_date)}" dir="ltr"></div>
          </div>
          <div class="field-row">
            <div class="field" data-l="he"><label for="f-lhe">תווית <span class="muted">(לא חובה)</span></label><input id="f-lhe" data-k="label_he" value="${e(state.label_he)}" placeholder="מקדמה 1 מתוך 2"></div>
            <div class="field" data-l="en"><label for="f-len">תווית באנגלית <span class="muted">(לא חובה)</span></label><input id="f-len" data-k="label_en" value="${e(state.label_en)}" dir="ltr" lang="en" placeholder="Advance payment 1 of 2"></div>
          </div>
        </section>` : `<section class="card">
          <h2 class="card-title">פירוט</h2>
          <ol class="items" id="items"></ol>
          <button class="pill pill-ghost pill-sm" type="button" id="add-line">+ שורה</button>
          <p class="sum">סה״כ <span id="sum"></span></p>
        </section>`}

        <details class="card more" id="more">
          <summary><span class="card-title">${pickable ? 'תאריכים, מטבע והערות' : 'תאריך והערות'}</span></summary>
          <div class="field-row">
            <div class="field"><label for="f-issue">תאריך הנפקה</label>
              <input id="f-issue" type="date" data-k="issue_date" value="${e(state.issue_date)}" dir="ltr">
              <p class="hint">ריק: יום ההנפקה.</p></div>
            ${doc.kind === 'invoice' ? `<div class="field"><label for="f-due">לתשלום עד</label>
              <input id="f-due" type="date" data-k="due_date" value="${e(state.due_date)}" dir="ltr">
              <p class="hint">ריק: ${n(settings.default_due_days)} ימים מההנפקה.</p></div>` : ''}
            ${doc.kind === 'quote' ? `<div class="field"><label for="f-valid">בתוקף עד</label>
              <input id="f-valid" type="date" data-k="valid_until" value="${e(state.valid_until)}" dir="ltr">
              <p class="hint">ריק: ${n(settings.default_quote_valid_days)} ימים מההנפקה.</p></div>` : ''}
          </div>
          ${pickable ? `<div class="field-row"><div class="field"><label for="f-cur">מטבע</label>
              <select id="f-cur" data-k="currency">${options([['ILS', 'שקל ₪'], ['USD', 'דולר $'], ['EUR', 'אירו €'], ['THB', 'באט ฿']].filter(([c]) => CURRENCIES.includes(c)), state.currency)}</select></div>
            <div class="field"><label for="f-project">פרויקט <span class="muted">(לא חובה)</span></label><select id="f-project" data-k="project_id"></select></div></div>` : ''}
          <div class="field" data-l="he"><label for="f-nhe">הערה במסמך</label><textarea id="f-nhe" data-k="notes_he" rows="2" dir="rtl">${e(state.notes_he)}</textarea></div>
          <div class="field" data-l="en"><label for="f-nen">הערה באנגלית</label><textarea id="f-nen" data-k="notes_en" rows="2" dir="ltr" lang="en">${e(state.notes_en)}</textarea></div>
        </details>

        <div class="actionbar">
          <button class="pill pill-cyan" type="button" id="issue">${issueLabel}</button>
          <button class="pill pill-ghost preview-toggle" type="button" id="toggle-preview" aria-controls="preview" aria-expanded="false">תצוגה מקדימה</button>
          <span class="save-state" id="save-state" role="status"></span>
        </div>
        <button class="linklike danger draft-delete" type="button" id="delete">${isVersion ? 'ביטול הגרסה החדשה' : 'מחיקת הטיוטה'}</button>
      </form>
      <div class="doc-preview" id="preview"></div>
    </div>
  </div>`;

  const $ = (s) => el.querySelector(s);
  const form = $('#draft');
  const saveState = $('#save-state');
  const itemsEl = $('#items');

  // ---- What is on screen ----
  const drawTitle = () => { $('#title').textContent = clientName(state.client_id) || 'טיוטה'; };
  const drawLang = () => el.querySelectorAll('[data-l]').forEach((x) => { x.hidden = x.dataset.l === 'he' ? !he() : !en(); });
  const projectSel = $('#f-project');
  const fillProjects = () => {
    if (!projectSel) return;
    const mine = projects.filter((p) => p.client_id === state.client_id);
    if (!mine.some((p) => p.id === state.project_id)) state.project_id = '';
    projectSel.innerHTML = `<option value="">ללא פרויקט</option>${options(mine.map((p) => [p.id, p.description]), state.project_id)}`;
  };
  const drawItems = () => {
    if (!itemsEl) return;
    const desc = (it, i, l) => {
      const other = l === 'he' ? it.description_en : it.description_he;
      const mineEmpty = !(l === 'he' ? it.description_he : it.description_en).trim();
      return `<div class="field"><label for="d-${l}-${i}">${l === 'he' ? 'תיאור' : 'תיאור באנגלית'}</label>
        <textarea id="d-${l}-${i}" data-ik="description_${l}" rows="2" dir="${l === 'he' ? 'rtl' : 'ltr'}"${l === 'en' ? ' lang="en"' : ''}>${e(l === 'he' ? it.description_he : it.description_en)}</textarea>
        ${state.lang !== 'both' && mineEmpty && other.trim() ? `<p class="hint">${l === 'en' ? 'בעברית' : 'באנגלית'}: <bdi>${e(other)}</bdi></p>` : ''}</div>`;
    };
    itemsEl.innerHTML = state.items.map((it, i) => `<li class="item${state.lang === 'both' ? ' is-both' : ''}" data-i="${i}">
      <span class="item-num" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
      ${he() ? desc(it, i, 'he') : ''}${en() ? desc(it, i, 'en') : ''}
      <div class="item-nums">
        <div class="field"><label for="d-p-${i}">מחיר</label><input id="d-p-${i}" data-ik="unit_price" data-money inputmode="decimal" dir="ltr" autocomplete="off" value="${e(it.unit_price)}"></div>
        <div class="field"><label for="d-q-${i}">כמות</label><input id="d-q-${i}" data-ik="qty" data-money inputmode="decimal" dir="ltr" autocomplete="off" value="${e(it.qty)}"></div>
        <p class="item-total"><span class="muted">סכום</span> <span data-total>${m(lineTotal(it), state.currency)}</span></p>
      </div>
      ${state.items.length > 1 ? `<button class="icon-btn" type="button" data-remove aria-label="מחיקת שורה ${i + 1}">×</button>` : ''}
    </li>`).join('');
  };
  const drawSum = () => { const s = $('#sum'); if (s) s.innerHTML = m(sum(), state.currency); };

  const preview = mountPreview($('#preview'), { onPick: isReceipt ? null : (i) => { showPreview(false); const f = $(`#d-p-${i}`); f?.focus(); f?.scrollIntoView({ block: 'center' }); } });
  let paintTimer = null;
  const paint = () => {
    const lines = isReceipt ? [] : state.items.map((it, src) => ({ ...it, src }))
      .filter((it) => it.description_he.trim() || it.description_en.trim() || parseAmount(it.unit_price))
      .map((it) => ({ ...it, qty: parseAmount(it.qty) || 0, unit_price: parseAmount(it.unit_price) || 0, line_total: lineTotal(it) }));
    preview.update({
      ...state, kind: doc.kind, status: 'draft', number: null, revision: doc.revision,
      issue_date: state.issue_date || null, due_date: state.due_date || null, valid_until: state.valid_until || null, payment_date: state.payment_date || null,
      amount: isReceipt ? parseAmount(state.amount) : null, items: lines,
      snapshot: liveSnapshot({ kind: doc.kind, settings, client: clients.find((c) => c.id === state.client_id), project: projects.find((p) => p.id === state.project_id),
        parent, parentBalance: parentBal, source, replaces, amount: parseAmount(state.amount) }),
    });
  };
  drawTitle(); drawLang(); fillProjects(); drawItems(); drawSum(); paint();

  // ---- Saving ----
  let rev = 0;          // grows with every keystroke
  let savedRev = 0;     // the last one the server has
  let running = null;
  let saveTimer = null;
  let lastSent = null;
  let gone = false;
  const say = (text, bad = false) => { saveState.textContent = text; saveState.classList.toggle('warn', bad); };

  // forIssue: also what only matters when the document goes out (the database checks it all again).
  function collect(forIssue = false) {
    const problems = [];
    const fields = {
      client_id: state.client_id, project_id: state.project_id || null, currency: state.currency, lang: state.lang,
      issue_date: state.issue_date || null, due_date: state.due_date || null, valid_until: state.valid_until || null,
      notes_he: state.notes_he.trim() || null, notes_en: state.notes_en.trim() || null,
    };
    if (isReceipt) {
      const a = parseAmount(state.amount);
      if (Number.isNaN(a) || (forIssue && !(a > 0))) problems.push({ text: 'חסר סכום תקין.', at: '#f-amount' });
      if (forIssue && !state.payment_date) problems.push({ text: 'חסר תאריך קבלת התשלום.', at: '#f-paid' });
      Object.assign(fields, { amount: a, payment_method: state.payment_method, payment_date: state.payment_date || null,
        label_he: state.label_he.trim() || null, label_en: state.label_en.trim() || null });
    }
    const lines = [];
    (isReceipt ? [] : state.items).forEach((it, i) => {
      const dh = it.description_he.trim(); const de = it.description_en.trim();
      if (!dh && !de && !String(it.unit_price).trim()) return;
      const q = parseAmount(it.qty); const p = parseAmount(it.unit_price);
      const at = `#d-${state.lang === 'en' || (state.lang === 'both' && dh) ? 'en' : 'he'}-${i}`;
      if (!dh && !de) problems.push({ text: `חסר תיאור בשורה ${i + 1}.`, at });
      else if (forIssue && state.lang !== 'en' && !dh) problems.push({ text: `חסר תיאור בעברית בשורה ${i + 1}.`, at });
      else if (forIssue && state.lang !== 'he' && !de) problems.push({ text: `חסר תיאור באנגלית בשורה ${i + 1}.`, at });
      if (p === null || Number.isNaN(p) || p < 0) problems.push({ text: `חסר מחיר בשורה ${i + 1}.`, at: `#d-p-${i}` });
      if (!(q > 0)) problems.push({ text: `חסרה כמות בשורה ${i + 1}.`, at: `#d-q-${i}` });
      lines.push({ id: it.id, description_he: dh || null, description_en: de || null, qty: q, unit_price: p });
    });
    if (forIssue && !isReceipt && !lines.length) problems.push({ text: 'צריך לפחות שורה אחת עם תיאור ומחיר.', at: `#d-${state.lang === 'en' ? 'en' : 'he'}-0` });
    return { fields, lines, problems };
  }
  const print = (fields, lines) => JSON.stringify([Object.keys(fields).sort().map((x) => fields[x] ?? null),
    lines.map((l) => [l.id, l.description_he ?? null, l.description_en ?? null, Number(l.qty), Number(l.unit_price)])]);

  async function send() {
    const at = rev;
    const { fields, lines, problems } = collect();
    if (problems.length) { say(problems[0].text); return false; }
    say('שומר…');
    lastSent = print(fields, lines);
    const push = () => api.saveDraft(doc.id, fields, lines, updatedAt);
    try {
      let d2;
      try { d2 = await push(); } catch (err) {
        if (err?.hint !== 'stale') throw err;
        // Maybe the other window is us: a save that arrived although its answer was lost.
        const [now, its] = await Promise.all([api.getDocument(doc.id), api.getItems(doc.id)]);
        const theirs = print(Object.fromEntries(Object.keys(fields).map((x) => [x, x === 'amount' && now[x] !== null ? Number(now[x]) : now[x]])), its);
        if (theirs !== lostPrint) throw err;
        updatedAt = now.updated_at;
        d2 = await push();
      }
      updatedAt = d2.updated_at;
      lostPrint = null;
      savedRev = at;
      if (rev === savedRev) { guard.dirty = false; local.drop(doc.id); say('נשמר'); } else keep();
      return true;
    } catch (err) {
      if (isOffline(err)) lostPrint = lastSent;
      say(isOffline(err) ? 'אין חיבור. נשמר במכשיר הזה.' : err?.hint === 'stale' ? 'נערך בחלון אחר. רענן.' : explainError(err), true);
      if (err?.hint === 'stale') toast(explainError(err), { error: true });
      if (isOffline(err) && !gone) { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 8000); }
      return false;
    }
  }
  let lostPrint = null;
  // Everything typed so far is on the server, or the reason why not is on screen.
  async function flush() {
    clearTimeout(saveTimer);
    while (running) await running;
    if (rev === savedRev) return true;
    running = send();
    const good = await running;
    running = null;
    return good && rev !== savedRev ? flush() : good;
  }
  const keep = () => local.set(doc.id, { base: updatedAt, state });
  const changed = () => {
    rev += 1;
    guard.dirty = true;
    keep();
    say('');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 1500);
    clearTimeout(paintTimer);
    paintTimer = setTimeout(paint, 180);
  };
  guard.flush = flush;
  guard.kept = true;    // whatever is not on the server is on this device
  if (restored) changed();

  // ---- Typing ----
  form.addEventListener('submit', (ev) => ev.preventDefault());
  form.addEventListener('focusin', (ev) => { if (ev.target.matches('[data-money]')) setTimeout(() => ev.target.select(), 0); });
  form.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.dataset.k) state[t.dataset.k] = t.value;
    if (t.dataset.ik) {
      const li = t.closest('.item');
      const it = state.items[Number(li.dataset.i)];
      it[t.dataset.ik] = t.value;
      li.querySelector('[data-total]').innerHTML = m(lineTotal(it), state.currency);
    }
    if (t.dataset.k === 'client_id') {
      fillProjects(); drawTitle();
      const lang = clients.find((c) => c.id === state.client_id)?.lang;
      if (lang && lang !== state.lang) { state.lang = lang; form.querySelector(`[name="lang"][value="${lang}"]`).checked = true; drawLang(); drawItems(); }
    }
    if (t.dataset.k === 'project_id') {
      const p = projects.find((x) => x.id === state.project_id);
      if (p && p.currency !== state.currency) { state.currency = p.currency; $('#f-cur').value = p.currency; drawItems(); }
    }
    if (t.dataset.k === 'lang') { drawLang(); drawItems(); }
    if (t.dataset.k === 'currency') drawItems();
    drawSum();
    changed();
  });
  $('#add-line')?.addEventListener('click', () => {
    state.items.push(newLine());
    drawItems(); drawSum(); changed();
    $(`#d-${he() ? 'he' : 'en'}-${state.items.length - 1}`)?.focus();
  });
  itemsEl?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-remove]');
    if (!btn) return;
    const i = Number(btn.closest('.item').dataset.i);
    state.items.splice(i, 1);
    drawItems(); drawSum(); changed();
    $(`#d-${he() ? 'he' : 'en'}-${Math.min(i, state.items.length - 1)}`)?.focus();
  });

  let editY = 0;
  function showPreview(on) {
    const layout = $('.doc-layout');
    if (layout.classList.contains('show-preview') === on) return;
    if (on) editY = scrollY;
    layout.classList.toggle('show-preview', on);
    const b = $('#toggle-preview');
    b.setAttribute('aria-expanded', String(on));
    b.textContent = on ? 'חזרה לעריכה' : 'תצוגה מקדימה';
    window.scrollTo(0, on ? $('#preview').getBoundingClientRect().top + scrollY - 80 : editY);
  }
  $('#toggle-preview').addEventListener('click', () => showPreview(!$('.doc-layout').classList.contains('show-preview')));

  $('#delete').addEventListener('click', async () => {
    const [title, text] = isVersion ? ['לבטל את הגרסה החדשה?', `<p>השינויים יימחקו. גרסה ${n(doc.revision - 1)} נשארת כמו שהיא.</p>`]
      : ['למחוק את הטיוטה?', '<p>אי אפשר לשחזר טיוטה שנמחקה. המספור לא נפגע.</p>'];
    if (!(await confirmDialog(title, text, isVersion ? 'ביטול הגרסה' : 'מחיקה', { danger: true }))) return;
    clearTimeout(saveTimer);
    while (running) await running;
    try {
      await api.deleteDraft(doc.id);
      gone = true; guard.dirty = false; local.drop(doc.id);
      toast(isVersion ? 'הגרסה החדשה בוטלה.' : 'הטיוטה נמחקה.');
      location.hash = isVersion && replaces ? `#/doc/${replaces.id}` : '#/docs';
    } catch (err) { toast(explainError(err), { error: true }); }
  });

  // ---- Issue: one press, one confirmation, one request ----
  const point = (p) => {
    toast(p.text, { error: true });
    showPreview(false);
    const f = $(p.at);
    if (f?.closest('details')) f.closest('details').open = true;
    f?.focus(); f?.scrollIntoView({ block: 'center' });
  };
  const askIssue = () => withBusy($('#issue'), 'בודק', async () => {
    const { problems } = collect(true);
    if (problems.length) { point(problems[0]); return null; }
    if (!(await flush())) { toast(saveState.textContent || 'השמירה לא הצליחה.', { error: true }); return null; }
    let pv;
    try { pv = await api.issuePreview(doc.id); } catch (err) { toast(explainError(err), { error: true }); return null; }
    if (pv.issued) return pv.number;
    const early = pv.min_issue_date && pv.issue_date < pv.min_issue_date;
    const now = money(pv.amount, state.currency);
    const body = early
      ? `<p>תאריך ההנפקה ${n(fmtDate(pv.issue_date))} מוקדם מ־${n(fmtDate(pv.min_issue_date))}, התאריך של המסמך הקודם. המספור חייב להישאר לפי הסדר.</p>`
      : isVersion
        ? `<p class="issue-sum">${Number(pv.old_amount) !== Number(pv.amount) ? `${n(money(pv.old_amount, replaces.currency))} <span aria-label="הופך ל">←</span> ` : ''}<strong>${n(now)}</strong></p>
           <p>המספר נשאר ${n(pv.next_number)}. גרסה ${n(doc.revision - 1)} תסומן כהוחלפה.</p>`
        : `<p class="issue-sum"><strong>${n(now)}</strong></p>
           <p>${e(clientName(state.client_id))} · ${n(pv.next_number)} · ${n(fmtDate(pv.issue_date))}</p>
           <p class="muted">${doc.kind === 'quote' ? 'צריך לשנות אחר כך? אפשר לפתוח גרסה חדשה.' : doc.kind === 'invoice' ? 'אחרי ההנפקה החשבון ננעל. מתקנים אותו בהודעת זיכוי.' : 'אחרי ההנפקה המסמך ננעל.'}</p>`;
    return openDialog({
      title: isVersion ? issueLabel : `הנפקת ${k.he}`,
      body: `${body}<p class="dialog-error" role="alert" hidden></p>`,
      actions: [
        { label: 'חזרה לעריכה', kind: 'ghost', value: '' },
        early
          ? { label: `להנפיק בתאריך ${fmtDate(pv.min_issue_date)}`, kind: 'primary', onClick: (dlg, btn) => withBusy(btn, 'מעדכן', async () => {
              state.issue_date = pv.min_issue_date;
              $('#f-issue').value = pv.min_issue_date;
              changed();
              return (await flush()) ? 'again' : undefined;
            }) }
          : { label: issueLabel, kind: 'primary', onClick: (dlg, btn) => withBusy(btn, 'מנפיק', async () => {
              let number;
              try { number = (await api.issueDocument(doc.id)).number; } catch (err) {
                // The answer may be lost although the document went out: ask before saying it failed.
                const real = await api.getDocument(doc.id).catch(() => null);
                if (real?.status === 'issued') number = real.number;
                else {
                  const box = dlg.querySelector('.dialog-error');
                  box.hidden = false;
                  box.textContent = explainError(err);
                  return undefined;
                }
              }
              return number;
            }) },
      ],
    });
  }).then((result) => {
    if (result === 'again') { askIssue(); return; }
    if (!result) return;
    gone = true; guard.dirty = false; local.drop(doc.id);
    toast(isVersion ? `גרסה ${doc.revision} מוכנה לשליחה.` : `המסמך הונפק: ${result}`);
    reload();
  });
  $('#issue').addEventListener('click', askIssue);

  // ---- Where to start ----
  const start = query?.get('edit') ? `#d-p-${Number(query.get('line')) || 0}` : !isReceipt && !items.length ? `#d-${he() ? 'he' : 'en'}-0` : null;
  if (start) setTimeout(() => { const f = $(start); f?.focus(); f?.scrollIntoView({ block: 'center' }); }, 60);

  return () => {
    clearTimeout(paintTimer); clearTimeout(saveTimer);
    guard.flush = null; guard.kept = false;
    preview.destroy();
    // "Edit" was pressed and nothing was changed: leave no draft behind.
    if (!gone && isVersion && rev === 0 && doc.created_at === doc.updated_at) api.deleteDraft(doc.id).catch(() => {});
    gone = true;
  };
}
