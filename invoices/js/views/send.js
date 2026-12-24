// "Send to the client" and "payment reminder": a ready message he reads, changes and sends himself.
// The app opens WhatsApp or the mail program; it cannot attach the PDF and cannot know that the message was sent.
import * as api from '../api.js';
import { e, n, openDialog, toast } from '../ui.js';
import { messageText, messageSubject, waLink, waNumber, mailLink } from '../message.js';

export async function sendDialog(doc, { purpose = 'send', balance, status, client, log = [], pdfUrl, onLogged }) {
  const reminder = purpose === 'reminder';
  let tone = reminder && log.some((x) => x.purpose === 'reminder') ? 'firm' : 'gentle';
  const texts = {};
  const text = () => (texts[tone] ??= messageText(doc, { purpose, tone, balance, status }));
  const email = client?.email || doc.snapshot?.client?.email || '';
  const phone = waNumber(client?.phone);
  const edit = `<a href="#/clients/${e(doc.client_id)}?field=${phone ? 'email' : 'phone'}&then=${e(doc.id)}" data-close>להוסיף</a>`;
  const missing = [!phone && 'טלפון', !email && 'אימייל'].filter(Boolean).join(' ו');
  const dir = doc.lang === 'en' ? 'ltr' : 'rtl';

  const done = openDialog({
    title: reminder ? 'תזכורת לתשלום' : 'שליחה ללקוח',
    wide: true,
    focus: false,
    body: `<ol class="steps">
        <li><span>${reminder ? 'רוצה לצרף שוב את החשבון? קודם שומרים אותו.' : 'שומרים את המסמך כקובץ.'}</span> <a class="pill pill-ghost pill-sm" href="${e(pdfUrl)}" target="_blank" rel="noopener">שמירה כ־PDF</a></li>
        <li><span>בודקים את ההודעה${reminder ? '' : ', שולחים ומצרפים את הקובץ'}.</span></li>
      </ol>
      ${reminder ? `<fieldset class="seg"><legend class="sr-only">נוסח</legend>
        <label><input type="radio" name="tone" value="gentle"${tone === 'gentle' ? ' checked' : ''}><span>עדין</span></label>
        <label><input type="radio" name="tone" value="firm"${tone === 'firm' ? ' checked' : ''}><span>ענייני</span></label></fieldset>` : ''}
      <div class="field"><label for="msg">ההודעה</label><textarea id="msg" rows="${doc.lang === 'both' ? 12 : 8}" dir="${dir}"${dir === 'ltr' ? ' lang="en"' : ''}>${e(text())}</textarea></div>
      <div class="send-row">
        <a class="pill pill-cyan" id="via-whatsapp" data-via="whatsapp" target="_blank" rel="noopener">וואטסאפ</a>
        <a class="pill pill-ink" id="via-email" data-via="email">מייל</a>
        <button class="pill pill-ghost" type="button" data-via="copy">העתקה</button>
      </div>
      ${missing ? `<p class="hint">חסר ${missing} בכרטיס הלקוח. ${edit}</p>` : ''}`,
    actions: [{ label: 'סגירה', kind: 'ghost', value: '' }],
  });

  const dlg = document.querySelector('dialog[open]');
  const area = dlg.querySelector('#msg');
  const links = () => {
    dlg.querySelector('#via-whatsapp').href = waLink(client?.phone, area.value);
    dlg.querySelector('#via-email').href = mailLink(email, messageSubject(doc, { purpose }), area.value);
  };
  links();
  area.addEventListener('input', () => { texts[tone] = area.value; links(); });
  dlg.querySelectorAll('[name="tone"]').forEach((r) => r.addEventListener('change', () => { tone = r.value; area.value = text(); links(); }));
  dlg.querySelector('[data-close]')?.addEventListener('click', () => dlg.close());
  dlg.querySelectorAll('[data-via]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.via === 'copy') {
      try { await navigator.clipboard.writeText(area.value); toast('ההודעה הועתקה.'); b.textContent = 'הועתק'; setTimeout(() => { b.textContent = 'העתקה'; }, 2000); } catch { area.select(); toast('לא הצלחתי להעתיק. הטקסט מסומן, אפשר להעתיק ידנית.', { error: true }); return; }
    }
    // The log is a help, not a condition: the message opens even if it cannot be written.
    api.logMessage(doc.id, purpose, b.dataset.via).then((row) => { log.unshift(row); onLogged?.(); }).catch(() => {});
  }));
  return done;
}

const VIA = { whatsapp: 'וואטסאפ', email: 'מייל', copy: 'העתקה' };
// "Opened", never "sent": that is all the app knows.
export function logRows(log, dayOf) {
  if (!log.length) return '';
  return `<dl class="facts" id="msg-log"><div class="facts-head"><dt>הודעות שהכנת</dt></div>${log.slice(0, 5).map((x) =>
    `<div><dt>${x.purpose === 'reminder' ? 'תזכורת' : 'שליחה'} · ${VIA[x.channel]}</dt><dd>${n(dayOf(x.at))}</dd></div>`).join('')}</dl>`;
}
