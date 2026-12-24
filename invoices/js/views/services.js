// Saved services and prices, and the picker the editor opens.
import * as api from '../api.js';
import { e, m, n, options, CURRENCIES, openDialog, confirmDialog, parseAmount, toast, fieldError, explainError, withBusy, empty } from '../ui.js';

export const serviceName = (s, lang = 'he') => (lang === 'en' ? s.name_en || s.name_he : s.name_he || s.name_en) || '';

// Add or edit one service. Resolves with the saved row, 'deleted', or null.
export function serviceDialog(s = {}, currency = 'ILS') {
  return openDialog({
    title: s.id ? 'עריכת שירות' : 'שירות חדש',
    body: `<div class="form">
      <div class="field"><label for="sv-he">שם השירות</label><textarea id="sv-he" rows="2" dir="rtl" placeholder="סרטון 30 שניות">${e(s.name_he || '')}</textarea></div>
      <div class="field"><label for="sv-en">באנגלית <span class="muted">(למסמכים באנגלית)</span></label><textarea id="sv-en" rows="2" dir="ltr" lang="en">${e(s.name_en || '')}</textarea></div>
      <div class="field-duo"><div class="field"><label for="sv-price">מחיר</label><input id="sv-price" inputmode="decimal" dir="ltr" autocomplete="off" value="${s.unit_price == null ? '' : e(Number(s.unit_price).toFixed(2))}"></div>
        <div class="field"><label for="sv-cur">מטבע</label><select id="sv-cur">${options(CURRENCIES.map((c) => [c, c]), s.currency || currency)}</select></div></div>
      <p class="dialog-error" role="alert" hidden></p></div>`,
    actions: [
      s.id ? { label: 'מחיקה', kind: 'danger', onClick: async () => {
        if (!(await confirmDialog('למחוק את השירות?', '<p>מסמכים קיימים לא משתנים.</p>', 'מחיקה', { danger: true }))) return undefined;
        try { await api.deleteService(s.id); return 'deleted'; } catch (err) { toast(explainError(err), { error: true }); return undefined; }
      } } : { label: 'ביטול', kind: 'ghost', value: '' },
      { label: 'שמירה', kind: 'primary', onClick: (dlg, btn) => withBusy(btn, 'שומר', async () => {
        const box = dlg.querySelector('.dialog-error');
        const fail = (t, at) => { if (at) fieldError(dlg.querySelector(at), t, box); else { box.hidden = false; box.textContent = t; } return undefined; };
        const row = { id: s.id, name_he: dlg.querySelector('#sv-he').value.trim(), name_en: dlg.querySelector('#sv-en').value.trim(),
          unit_price: parseAmount(dlg.querySelector('#sv-price').value), currency: dlg.querySelector('#sv-cur').value };
        if (!row.name_he && !row.name_en) return fail('חסר שם לשירות.', '#sv-he');
        if (row.unit_price === null || !(row.unit_price >= 0)) return fail('חסר מחיר.', '#sv-price');
        try { return await api.saveService(row); } catch (err) { return fail(explainError(err)); }
      }) },
    ],
  });
}

// The picker in the editor. Resolves with a service, or null.
export async function pickService({ services, lang, currency, lines }) {
  const fits = services.filter((s) => s.currency === currency);
  const known = new Set(services.flatMap((s) => [s.name_he, s.name_en]).filter(Boolean));
  const fresh = lines.filter((l) => !known.has(l.description_he.trim()) && !known.has(l.description_en.trim()));
  let picked = null;
  const done = openDialog({
    title: 'שירותים שמורים',
    focus: false,
    body: `${fits.length ? `<ul class="rows picks">${fits.map((s) => `<li><button type="button" class="row" data-pick="${e(s.id)}">
        <span class="row-main"><span class="row-title" dir="auto">${e(serviceName(s, lang))}</span></span><span class="row-end">${m(s.unit_price, s.currency)}</span></button></li>`).join('')}</ul>`
      : `<p class="muted">${services.length ? 'אין שירות שמור במטבע של המסמך הזה.' : 'עוד אין שירותים שמורים. שומרים פעם אחת, ובפעם הבאה המחיר מתמלא לבד.'}</p>`}
      ${fresh.length ? `<div class="keep"><h3>לשמור מהמסמך הזה</h3>${fresh.map((l, i) => `<button type="button" class="linklike" data-keep="${i}"><span dir="auto">${e((lang === 'en' ? l.description_en || l.description_he : l.description_he || l.description_en).trim())}</span> · ${m(l.unit_price, currency)}</button>`).join('')}</div>` : ''}`,
    actions: [{ label: 'סגירה', kind: 'ghost', value: '' }],
  });
  const dlg = document.querySelector('dialog[open]');
  dlg.addEventListener('click', async (ev) => {
    const p = ev.target.closest('[data-pick]');
    if (p) { picked = services.find((s) => s.id === p.dataset.pick); dlg.close(); return; }
    const k = ev.target.closest('[data-keep]');
    if (!k || k.getAttribute('aria-disabled') === 'true') return;
    const l = fresh[Number(k.dataset.keep)];
    k.setAttribute('aria-disabled', 'true');
    try {
      services.push(await api.saveService({ name_he: l.description_he.trim(), name_en: l.description_en.trim(), unit_price: l.unit_price, currency }));
      k.textContent = 'נשמר';
      toast('השירות נשמר.');
    } catch (err) { k.removeAttribute('aria-disabled'); toast(explainError(err), { error: true }); }
  });
  await done;
  return picked;
}

export default async function (el) {
  const [services, settings] = await Promise.all([api.listServices(), api.getSettings()]);
  const draw = () => {
    el.innerHTML = `<div class="page page-narrow">
      <header class="page-head"><p class="eyebrow"><a href="#/settings">הגדרות</a></p><h1 class="display page-title">שירותים ומחירים</h1>
        <p class="page-sub">בוחרים שירות בזמן כתיבת הצעה או חשבון, והתיאור והמחיר מתמלאים לבד.</p>
        <div class="page-actions"><button class="pill pill-cyan" type="button" id="add">שירות חדש</button></div></header>
      ${services.length ? `<ul class="rows picks">${services.map((s) => `<li><button type="button" class="row" data-id="${e(s.id)}">
        <span class="row-main"><span class="sr-only">עריכת </span><span class="row-title" dir="auto">${e(serviceName(s))}</span>${s.name_he && !s.name_en ? '<span class="row-sub">בלי שם באנגלית</span>' : ''}</span><span class="row-end">${m(s.unit_price, s.currency)}</span></button></li>`).join('')}</ul>
        <p class="hint">שינוי מחיר כאן לא משנה מסמכים שכבר נכתבו.</p>`
      : empty('עוד אין שירותים שמורים', 'אפשר להוסיף כאן, או לשמור שורה מתוך מסמך.')}
    </div>`;
    el.querySelector('#add').addEventListener('click', () => open());
    el.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => open(services.find((s) => s.id === b.dataset.id))));
  };
  const open = async (s) => {
    const r = await serviceDialog(s, settings.default_currency);
    if (!r || !el.isConnected) return;
    const i = services.findIndex((x) => x.id === s?.id);
    if (r === 'deleted') services.splice(i, 1); else if (i >= 0) services[i] = r; else services.push(r);
    services.sort((a, b) => serviceName(a).localeCompare(serviceName(b), 'he'));
    draw();
    toast(r === 'deleted' ? 'השירות נמחק.' : 'נשמר.');
    (el.querySelector(`[data-id="${r.id}"]`) || el.querySelector('#add')).focus();
  };
  draw();
}
