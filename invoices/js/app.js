// App entry. Order matters: finish a magic-link sign-in (?code=...) BEFORE the hash router reads the address.
import * as config from '../config.js';
import { configured, OWNER_EMAIL, completeSignInFromUrl, currentSession, sendLink, signOut, sb } from './auth.js';
import { e, guard, toast } from './ui.js';

const root = document.getElementById('app');
const RESEND_SECONDS = 60;

const logos = (cls = 'login-logo') => `
  <img class="${cls} logo-on-light" src="assets/img/bfain-logo-light-bg.svg" alt="bfain.studio" width="70" height="34">
  <img class="${cls} logo-on-dark" src="assets/img/bfain-logo-dark-bg.svg" alt="" width="70" height="34">`;

// ---------------- Sign-in ----------------
function loginView({ error = '', sentTo = '', email = OWNER_EMAIL, moved = false } = {}) {
  document.title = 'כניסה · bfain.studio';
  root.innerHTML = `<main class="login" aria-labelledby="login-title">
    <div class="login-card">
      ${logos()}
      <p class="eyebrow">מסמכים · bfain.studio</p>
      <h1 id="login-title" class="display">כניסה</h1>
      ${devChip()}
      ${sentTo ? `
        <div class="sent">
          <div class="notice" role="status"><strong>שלחנו לינק כניסה למייל. פתח אותו באותו דפדפן.</strong>
            <span class="muted">נשלח אל <bdi>${e(sentTo)}</bdi></span></div>
          <button class="linklike" type="button" id="resend" disabled>שליחה חוזרת בעוד <bdi id="countdown">${RESEND_SECONDS}</bdi> שניות</button>
        </div>` : `
        <p class="lead">נשלח לינק כניסה לכתובת שלך. פתח אותו באותו דפדפן.</p>
        ${error ? `<div class="notice is-error" role="alert" id="login-err">${e(error)}</div>` : ''}
        <form id="login-form" novalidate>
          <div class="field">
            <label for="email">אימייל</label>
            <input id="email" name="email" type="email" dir="ltr" autocomplete="email" inputmode="email" required${moved && error ? ' aria-invalid="true" aria-describedby="login-err"' : ''} value="${e(email)}">
          </div>
          <button class="pill pill-cyan" type="submit" id="send">שליחת לינק כניסה</button>
        </form>`}
    </div>
  </main>`;

  if (sentTo) {
    const sent = root.querySelector('.sent .notice');
    sent.tabIndex = -1;
    sent.focus();
    const btn = document.getElementById('resend');
    const count = document.getElementById('countdown');
    let left = RESEND_SECONDS;
    const timer = setInterval(() => {
      left -= 1;
      if (left > 0) { count.textContent = String(left); return; }
      clearInterval(timer);
      btn.disabled = false;
      btn.textContent = 'לא הגיע? שליחה חוזרת';
    }, 1000);
    btn.addEventListener('click', () => { clearInterval(timer); loginView({ moved: true, email: sentTo }); });
    return;
  }

  const form = document.getElementById('login-form');
  if (moved) form.email.focus();
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('send');
    if (btn.disabled) return;               // one request per click, never two
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner" aria-hidden="true"></span>שולח';
    const email = form.email.value;
    const res = await sendLink(email);
    if (res.ok) loginView({ sentTo: email.trim().toLowerCase() });
    else loginView({ error: res.message, email, moved: true });
  });
}

function notConfiguredView() {
  root.innerHTML = `<section class="login"><div class="login-card">
    ${logos()}
    <h1 class="display">כניסה</h1>
    <div class="notice is-error" role="alert"><strong>חסרים פרטי החיבור ל-Supabase.</strong>
      הרץ <bdi>node scripts/invoices-config.mjs</bdi> כדי למלא את <bdi>invoices/config.js</bdi>.</div>
  </div></section>`;
}

const devChip = () => (config.DEV_MODE
  ? '<p class="dev-chip" title="scripts/invoices-dev-server.mjs">שרת מקומי · נתוני בדיקה בלבד</p>' : '');

// ---------------- Signed in: layout and router ----------------
const ICONS = {
  home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  docs: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm7 0v5h5M9 13h6M9 17h6"/>',
  clients: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18.5 20a6.5 6.5 0 0 0-2.5-5.1"/>',
  projects: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};
const NAV = [
  ['#/', 'ראשי', 'home', /^#\/?$/],
  ['#/docs', 'מסמכים', 'docs', /^#\/(docs|doc|new)/],
  ['#/clients', 'לקוחות', 'clients', /^#\/clients/],
  ['#/projects', 'פרויקטים', 'projects', /^#\/projects/],
  ['#/settings', 'הגדרות', 'settings', /^#\/(settings|services|export)/],
];
const icon = (name) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;

const ROUTES = [
  [/^#\/?$/, () => import('./views/dashboard.js')],
  [/^#\/docs(?:\/([a-z_]+))?$/, () => import('./views/documents.js')],
  [/^#\/doc\/([0-9a-f-]{36})$/, () => import('./views/document.js')],
  [/^#\/new$/, () => import('./views/new.js')],
  [/^#\/clients$/, () => import('./views/clients.js')],
  [/^#\/clients\/(new|[0-9a-f-]{36})$/, () => import('./views/client.js')],
  [/^#\/projects$/, () => import('./views/projects.js')],
  [/^#\/projects\/(new|[0-9a-f-]{36})$/, () => import('./views/project.js')],
  [/^#\/settings$/, () => import('./views/settings.js')],
  [/^#\/services$/, () => import('./views/services.js')],
  [/^#\/export$/, () => import('./views/export.js')],
];

let cleanup = null;
let currentHash = '';
let renderToken = 0;
const places = new Map();   // how far each visited page was scrolled, by its entry in the browser's history
let entry = 0;
let entries = 0;

function shell() {
  root.innerHTML = `<div class="layout">
    <header class="topbar">
      <a class="brand" href="#/" aria-label="bfain.studio מסמכים, ראשי">${logos('brand-logo')}<span class="brand-name">מסמכים</span></a>
      ${devChip()}
      <nav class="mainnav" aria-label="ניווט ראשי">${NAV.map(([href, label]) => `<a href="${href}">${label}</a>`).join('')}</nav>
      <a class="pill pill-cyan pill-sm topbar-new" href="#/new"><span aria-hidden="true">+</span> מסמך חדש</a>
    </header>
    <div class="waiting" role="status" aria-label="טוען"></div>
    <main id="view" class="view" tabindex="-1"></main>
    <nav class="tabbar" aria-label="ניווט">${NAV.map(([href, label, ic]) => `<a href="${href}">${icon(ic)}<span>${label}</span></a>`).join('')}</nav>
  </div>`;
}

function markNav(hash) {
  for (const a of root.querySelectorAll('.mainnav a, .tabbar a')) {
    const item = NAV.find(([href]) => href === a.getAttribute('href'));
    if (item && item[3].test(hash)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

async function route() {
  const full = location.hash || '#/';
  if (entry) places.set(entry, scrollY);
  if (guard.dirty && full !== currentHash) {
    if (guard.flush && await guard.flush()) guard.dirty = false;   // the draft editor saves by itself
    else if (guard.kept) { guard.dirty = false; toast('השינויים נשמרו במכשיר הזה ויחכו בטיוטה.'); }
    else if (!window.confirm('יש שינויים שלא נשמרו. לעזוב בלי לשמור?')) {
      history.replaceState({ entry }, '', currentHash);
      return;
    }
    guard.dirty = false;
  }
  const again = full === currentHash;
  currentHash = full;
  const visited = history.state?.entry;            // set: "back" or "forward" to a page that was open before
  const place = visited && !again ? places.get(visited) || 0 : 0;
  entry = visited || (entries += 1);
  if (!visited) history.replaceState({ entry }, '');
  document.querySelectorAll('dialog[open]').forEach((x) => x.close());   // "back" on a phone leaves no window behind
  const [hash, qs] = full.split('?');
  const query = new URLSearchParams(qs || '');
  const match = ROUTES.find(([re]) => re.test(hash));
  const view = document.getElementById('view');
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  markNav(hash);
  const token = ++renderToken;
  if (!match) { view.inert = false; view.innerHTML = '<div class="page"><h1 class="display page-title" tabindex="-1">הדף לא נמצא</h1><a class="linklike" href="#/">לדף הראשי</a></div>'; document.title = 'הדף לא נמצא · bfain.studio'; view.querySelector('h1').focus(); return; }
  // The old page stays (untouchable) until the new one is ready. A thin bar shows only when that takes a while.
  view.inert = true;
  const slow = setTimeout(() => root.querySelector('.layout')?.classList.add('is-waiting'), view.firstElementChild ? 400 : 0);
  const ready = () => { clearTimeout(slow); if (token === renderToken) root.querySelector('.layout')?.classList.remove('is-waiting'); };
  // Each page writes into its own element, which takes the old one's place with its first write.
  // A page that arrives after the person moved on writes into an element nobody sees.
  const next = view.cloneNode(false);
  next.inert = false;
  const show = () => { if (token === renderToken && !next.isConnected) { view.replaceWith(next); ready(); } };
  Object.defineProperty(next, 'innerHTML', { configurable: true, set(html) { delete next.innerHTML; show(); next.innerHTML = html; } });
  try {
    const mod = await match[1]().catch(reloadOnUpdate);
    if (token !== renderToken) return;
    const params = hash.match(match[0]).slice(1);
    const result = await mod.default(next, params, query);
    if (token !== renderToken) { if (typeof result === 'function') result(); return; }
    show();
    cleanup = typeof result === 'function' ? result : null;
    const h1 = next.querySelector('h1');
    document.title = `${h1 ? h1.textContent.trim() : 'מסמכים'} · bfain.studio`;
    if (h1) h1.tabIndex = -1;
    if (!next.contains(document.activeElement) || document.activeElement === next) (h1 || next).focus({ preventScroll: true });
    window.scrollTo(0, place);
  } catch (err) {
    if (token !== renderToken) return;
    console.error(err);
    next.innerHTML = `<div class="page"><div class="notice is-error" role="alert"><strong>משהו השתבש בטעינה.</strong> בדוק את החיבור ונסה שוב. <button class="linklike" type="button" id="again">טעינה מחדש</button></div></div>`;
    next.querySelector('#again').addEventListener('click', route);
    next.querySelector('#again').focus();
  }
}

// A tab left open across an update can ask for a page that no longer fits the modules it already holds.
// Loading the app again fixes that; the time stamp keeps it to one attempt.
function reloadOnUpdate(err) {
  const last = Number(sessionStorage.getItem('bfain-reloaded')) || 0;
  if (!(err instanceof SyntaxError) || Date.now() - last < 60000) throw err;
  sessionStorage.setItem('bfain-reloaded', String(Date.now()));
  location.reload();
  return new Promise(() => {});
}

function startApp() {
  history.scrollRestoration = 'manual';
  shell();
  addEventListener('hashchange', route);
  // A tap on the tab that is already open clears the entry's state: put it back, so "back" still finds the place.
  addEventListener('popstate', () => { if (!history.state?.entry && (location.hash || '#/') === currentHash) history.replaceState({ entry }, ''); });
  addEventListener('beforeunload', (ev) => { if (guard.dirty) { ev.preventDefault(); ev.returnValue = ''; } });
  route();
}

async function boot() {
  if (!configured) return notConfiguredView();
  const back = await completeSignInFromUrl();      // must come before any routing
  const session = await currentSession();
  if (!session) return loginView({ error: back.status === 'error' ? back.message : '' });
  startApp();
  sb.auth.onAuthStateChange((event) => {
    if (event !== 'SIGNED_OUT') return;
    // What was typed and not sent yet waits on this device (views/draft.js) and comes back after signing in.
    const unsaved = guard.dirty;
    guard.dirty = false;
    renderToken += 1;
    if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
    removeEventListener('hashchange', route);
    loginView({ error: unsaved ? 'צריך להיכנס מחדש. מה שכתבת נשמר במכשיר הזה ויחכה בטיוטה.' : '' });
  });
}

export async function logout() { guard.dirty = false; (await import('./views/draft.js')).dropLocalDrafts(); await signOut(); }

boot();
