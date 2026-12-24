// Settings: supplier details, the optional identifier, every legal text, defaults. No code changes needed.
import { getSettings, saveSettings } from '../api.js';
import { logout } from '../app.js';
import { fieldError, e, d, options, CURRENCIES, toast, explainError, withBusy, guard } from '../ui.js';

const HE = { dir: 'rtl', lang: 'he' };

export default async function (el) {
  const s = await getSettings();
  const text = (k, label, { dir = 'ltr', lang = 'en', hint = '', rows = 0 } = {}) => `
    <div class="field"><label for="s-${k}">${label}</label>
      ${rows ? `<textarea id="s-${k}" name="${k}" rows="${rows}" dir="${dir}" lang="${lang}">${e(s[k] || '')}</textarea>`
        : `<input id="s-${k}" name="${k}" dir="${dir}" lang="${lang}" value="${e(s[k] || '')}">`}
      ${hint ? `<p class="hint">${hint}</p>` : ''}</div>`;

  el.innerHTML = `<div class="page page-narrow">
    <header class="page-head"><p class="eyebrow">הגדרות</p><h1 class="display page-title">הגדרות</h1>
      <p class="page-sub">שינויים כאן חלים על מסמכים שיונפקו מעכשיו. מסמך שכבר הונפק שומר את מה שהיה בו ברגע ההנפקה.</p></header>
    <a class="card card-link" href="#/services"><span class="card-title">שירותים ומחירים</span><span class="hint">רשימה שממלאת תיאור ומחיר במסמכים.</span></a>
    <form class="form" id="settings-form" novalidate>
      <section class="card">
        <h2 class="card-title">הפרטים שלך במסמכים</h2>
        <div class="field-row">${text('supplier_name_he', 'שם בעברית', HE)}${text('supplier_name', 'שם באנגלית')}</div>
        ${text('supplier_address_he', 'כתובת בעברית', { ...HE, rows: 2, hint: 'ריק: גם במסמך בעברית תופיע הכתובת באנגלית.' })}
        ${text('supplier_address', 'כתובת באנגלית', { rows: 2 })}
        ${text('trading_as', 'שם העסק')}
        <div class="field-row">${text('supplier_email', 'אימייל')}${text('supplier_phone', 'טלפון')}</div>
      </section>
      <section class="card" id="pay-card">
        <h2 class="card-title">פרטי תשלום</h2>
        <p class="hint">מופיעים בכל חשבון חדש, מתחת לסכום. לא מופיעים בהצעות ובקבלות.</p>
        ${text('payment_details_he', 'בעברית', { ...HE, rows: 4 })}
        ${text('payment_details_en', 'באנגלית', { rows: 4 })}
      </section>
      <section class="card">
        <h2 class="card-title">הטקסטים הקבועים</h2>
        <p class="hint">במסמך בעברית מופיע רק הטקסט בעברית. במסמך באנגלית, רק האנגלית.</p>
        ${text('footer_text_he', 'שורה בתחתית כל מסמך', { ...HE, rows: 2 })}
        ${text('footer_text', 'אותה שורה באנגלית', { rows: 2 })}
        ${text('quote_terms_text_he', 'תנאים בהצעת מחיר', { ...HE, rows: 2 })}
        ${text('quote_terms_text', 'תנאים בהצעת מחיר, באנגלית', { rows: 2 })}
        ${text('payment_terms_text_he', 'תנאי תשלום בחשבון', { ...HE, rows: 2 })}
        ${text('payment_terms_text', 'תנאי תשלום בחשבון, באנגלית', { rows: 2 })}
        ${text('notes_default_he', 'הערה קבועה למסמכים חדשים', { ...HE, rows: 2 })}
        ${text('notes_default_en', 'הערה קבועה, באנגלית', { rows: 2 })}
      </section>
      <section class="card">
        <h2 class="card-title">מספר מזהה</h2>
        <label class="switch"><input type="checkbox" name="show_identifier"${s.show_identifier ? ' checked' : ''}><span>להציג מספר מזהה במסמכים</span></label>
        <div class="field-row">${text('identifier_label', 'שם המספר, באנגלית')}${text('identifier_value', 'המספר')}</div>
      </section>
      <section class="card">
        <h2 class="card-title">ברירות מחדל</h2>
        <div class="field-row">
          <div class="field"><label for="s-cur">מטבע</label><select id="s-cur" name="default_currency">${options(CURRENCIES.map((c) => [c, c]), s.default_currency)}</select></div>
          <div class="field"><label for="s-due">ימים לתשלום</label><input id="s-due" name="default_due_days" inputmode="numeric" dir="ltr" value="${e(s.default_due_days)}"></div>
          <div class="field"><label for="s-valid">תוקף הצעה (ימים)</label><input id="s-valid" name="default_quote_valid_days" inputmode="numeric" dir="ltr" value="${e(s.default_quote_valid_days)}"></div>
        </div>
      </section>
      <div class="actionbar"><button class="pill pill-cyan" type="submit" id="save">שמירה</button></div>
    </form>
    <section class="section">
      <div class="section-head"><h2>ייצוא וגיבוי</h2></div>
      <p class="muted">גיבוי אחרון: ${s.last_backup_at ? d(s.last_backup_at.slice(0, 10)) : 'עוד לא'}</p>
      <a class="pill pill-ghost" href="#/export">ייצוא לרואת החשבון וגיבוי</a>
    </section>
    <section class="section">
      <button class="linklike" type="button" id="signout">התנתקות</button>
    </section>
  </div>`;

  const form = el.querySelector('#settings-form');
  form.addEventListener('input', () => { guard.dirty = true; });
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = new FormData(form);
    const due = Number(f.get('default_due_days'));
    const valid = Number(f.get('default_quote_valid_days'));
    if (!String(f.get('supplier_name')).trim()) { fieldError(form.supplier_name, 'חסר השם שלך באנגלית.'); return; }
    for (const [days, at] of [[due, form.default_due_days], [valid, form.default_quote_valid_days]]) {
      if (!at.value.trim() || !Number.isInteger(days) || days < 0 || days > 365) { fieldError(at, 'צריך מספר שלם בין 0 ל־365.'); return; }
    }
    const patch = { show_identifier: form.show_identifier.checked, default_currency: f.get('default_currency'), default_due_days: due, default_quote_valid_days: valid };
    for (const k of ['supplier_name_he', 'supplier_address_he', 'footer_text_he', 'payment_terms_text_he', 'quote_terms_text_he', 'supplier_name', 'trading_as', 'supplier_address', 'supplier_email', 'supplier_phone', 'identifier_label', 'identifier_value',
      'footer_text', 'payment_terms_text', 'quote_terms_text', 'notes_default_he', 'notes_default_en', 'payment_details_he', 'payment_details_en']) {
      patch[k] = String(f.get(k) ?? '').trim() || null;
    }
    withBusy(el.querySelector('#save'), 'שומר', async () => {
      try { await saveSettings(patch); guard.dirty = false; toast('ההגדרות נשמרו.'); } catch (err) { toast(explainError(err), { error: true }); }
    });
  });
  el.querySelector('#signout').addEventListener('click', () => logout());
}
