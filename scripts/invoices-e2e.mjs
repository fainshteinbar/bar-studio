// End-to-end test of the documents app in Google Chrome, against the local Supabase stand-in
// (scripts/invoices-dev-server.mjs: same install.sql on pglite). Nothing here reaches production.
//   node scripts/invoices-e2e.mjs            -> pass/fail list; screenshots in shots-local/invoices/app-*.png
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { startDevServer } from './invoices-dev-server.mjs';

const PORT = Number(process.env.PORT || 4182);
const OUT = 'shots-local/invoices';
mkdirSync(OUT, { recursive: true });
const dev = await startDevServer({ port: PORT, quiet: true });
const APP = `${dev.base}/invoices/`;
const browser = await chromium.launch({ channel: 'chrome' });
const results = [];
const ids = {};
let page;
const errors = [];
const rpcCalls = [];

async function step(name, fn) {
  try { await fn(); results.push(`PASS  ${name}`); console.log(`PASS  ${name}`); }
  catch (err) {
    results.push(`FAIL  ${name}\n      ${String(err.message).split('\n')[0]}`);
    console.log(results.at(-1), String(err.message).split('\n').slice(1, 4).join(' | '));
    await page?.screenshot({ path: `${OUT}/app-fail-${results.length}.png` }).catch(() => {});
  }
}
const toast = (text) => page.locator('.toast', { hasText: text }).first().waitFor({ timeout: 8000 });
const dialog = () => page.locator('dialog[open]');
const openMore = () => page.evaluate(() => { document.querySelector('#more').open = true; });
const savedState = () => page.locator('#save-state', { hasText: /^נשמר$/ }).waitFor({ timeout: 8000 });
const numbered = (x) => page.locator('.page-head .eyebrow', { hasText: x }).waitFor();
const idFromUrl = () => page.url().match(/#\/doc\/([0-9a-f-]{36})/)[1];

async function signIn(p) {
  await p.goto(APP);
  await p.getByRole('button', { name: 'שליחת לינק כניסה' }).click();
  await p.getByText('שלחנו לינק כניסה למייל').waitFor();
  const { link } = await (await p.request.get(`${dev.base}/__dev/last-link`)).json();
  await p.goto(link);
  await p.getByRole('heading', { name: 'שלום בר' }).waitFor();
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'he-IL', acceptDownloads: true });
page = await ctx.newPage();
page.setDefaultTimeout(8000);
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && !/status of 400/.test(m.text()) && errors.push(m.text()));
// A refused save after a lost answer is part of one test below; any other refusal is an error.
page.on('response', (r) => { if (r.status() >= 400 && !(r.url().includes('/rpc/save_draft') && r.status() === 400)) errors.push(`${r.status()} ${r.url()}`); });
page.on('request', (r) => { if (r.url().includes('/rest/v1/rpc/issue_document')) rpcCalls.push(r.url()); });

await step('sign in with the magic link, land on the dashboard with a clean address', async () => {
  await signIn(page);
  assert.equal(page.url(), `${APP}#/`);
});

await step('settings: the address is typed here and saved', async () => {
  await page.goto(`${APP}#/settings`);
  await page.fill('#s-supplier_address', '88 Sample Lane, Bangkok 10110, Thailand');
  await page.getByRole('button', { name: 'שמירה' }).click();
  await toast('ההגדרות נשמרו');
});

await step('client with a display name only', async () => {
  await page.goto(`${APP}#/clients/new`);
  await page.fill('#c-display_name', 'לקוח בדיקה');
  await page.getByRole('button', { name: 'הוספה' }).click();
  await page.waitForURL(/#\/clients\/[0-9a-f-]{36}$/);
  ids.client = page.url().split('/').pop();
});

await step('project: ₪3,600, 50/50', async () => {
  await page.goto(`${APP}#/projects/new?client=${ids.client}`);
  await page.fill('#p-desc', 'הפקת סרטון בדיקה: תסריט, סטוריבורד, יצירת וידאו וקריינות');
  await page.fill('#p-total', '3600');
  await page.fill('#p-terms', '50/50');
  await page.getByRole('button', { name: 'הוספה' }).click();
  await page.waitForURL(/#\/projects\/[0-9a-f-]{36}$/);
  ids.project = page.url().split('/').pop();
});

await step('invoice draft from the project: the first line comes from the project', async () => {
  await page.getByRole('link', { name: 'חשבון מהפרויקט' }).click();
  await page.getByRole('button', { name: 'המשך' }).click();
  await page.waitForURL(/#\/doc\//);
  ids.invoice = idFromUrl();
  assert.match(await page.inputValue('#d-he-0'), /סרטון בדיקה/);
  assert.equal(await page.inputValue('#d-p-0'), '3600.00');
  assert.equal(await page.locator('#d-en-0').count(), 0, 'a Hebrew document has no English field');
  await page.locator('.seg label', { hasText: 'שתיהן' }).click();
  await page.fill('#d-en-0', 'Test film production: script, storyboard, video generation and narration');
  await openMore();
  await page.fill('#f-due', '2026-11-02');
  await savedState();
  const frame = page.frameLocator('.doc-preview iframe');
  await frame.getByText('Test film production').waitFor();
  await frame.locator('.watermark', { hasText: 'DRAFT' }).waitFor();
});

await step('issue: the confirm button locks, a double click sends one request, the number is 0001', async () => {
  rpcCalls.length = 0;
  await page.locator('#issue').click();
  await dialog().getByText('INV-2026-0001').waitFor();
  const confirm = dialog().getByRole('button', { name: 'הנפקה' });
  await confirm.click();
  await confirm.click({ force: true, timeout: 500 }).catch(() => {});
  await numbered('INV-2026-0001');
  assert.equal(rpcCalls.length, 1, `issue_document called ${rpcCalls.length} times`);
  await page.screenshot({ path: `${OUT}/app-invoice-issued-desktop.png` });
});

await step('receipt in one click: 1,800 suggested from 50/50, paid 05.10, labelled "מקדמה 1 מתוך 2"', async () => {
  await page.getByRole('button', { name: 'קבלה על תשלום' }).click();
  assert.equal(await dialog().locator('#r-amount').inputValue(), '1800.00');
  await dialog().locator('#r-date').fill('2026-10-05');
  await dialog().getByRole('button', { name: 'יצירת טיוטת קבלה' }).click();
  await page.waitForURL((u) => !u.href.includes(ids.invoice));
  ids.receipt = idFromUrl();
  assert.equal(await page.inputValue('#f-lhe'), 'מקדמה 1 מתוך 2');
  assert.equal(await page.inputValue('#f-len'), 'Advance payment 1 of 2');
  await page.screenshot({ path: `${OUT}/app-receipt-draft-desktop.png` });
  await page.locator('#issue').click();
  await dialog().getByText('REC-2026-0001').waitFor();
  await dialog().getByRole('button', { name: 'הנפקה' }).click();
  await numbered('REC-2026-0001');
  const frame = page.frameLocator('.doc-preview iframe');
  await frame.getByText('Advance payment 1 of 2').waitFor();
});

await step('the invoice now shows partially paid with ₪1,800 open', async () => {
  await page.goto(`${APP}#/doc/${ids.invoice}`);
  await page.locator('.page-sub .chip', { hasText: 'שולם חלקית' }).waitFor();
  assert.match(await page.locator('.facts .is-strong dd').innerText(), /1,800\.00/);
});

await step('duplicate makes an editable draft; deleting it leaves numbering untouched', async () => {
  await page.getByRole('button', { name: 'שכפול למסמך חדש' }).click();
  await page.waitForURL((u) => !u.href.includes(ids.invoice));
  await page.locator('#issue').waitFor();
  await page.getByRole('button', { name: 'מחיקת הטיוטה' }).click();
  await dialog().getByRole('button', { name: 'מחיקה' }).click();
  await page.waitForURL(/#\/docs$/);
});

await step('credit note from the invoice: 500 credited, balance 1,300', async () => {
  await page.goto(`${APP}#/doc/${ids.invoice}`);
  await page.getByRole('button', { name: 'הודעת זיכוי' }).click();
  await page.waitForURL((u) => !u.href.includes(ids.invoice));
  await page.fill('#d-p-0', '500');
  await page.locator('#issue').click();
  await dialog().getByText('CRN-2026-0001').waitFor();
  await dialog().getByRole('button', { name: 'הנפקה' }).click();
  await numbered('CRN-2026-0001');
  await page.goto(`${APP}#/doc/${ids.invoice}`);
  await page.locator('.facts .is-strong dd', { hasText: '1,300.00' }).waitFor();
});

await step('an issue date before the last invoice is blocked, with a one-click fix', async () => {
  await page.goto(`${APP}#/new?client=${ids.client}&kind=invoice`);
  await page.getByRole('button', { name: 'המשך' }).click();
  await page.waitForURL(/#\/doc\//);
  await page.fill('#d-he-0', 'שורה');
  await page.fill('#d-p-0', '100');
  await openMore();
  await page.fill('#f-issue', '2026-01-05');
  await page.locator('#issue').click();
  await dialog().getByText('מוקדם מ־').waitFor();
  await dialog().getByRole('button', { name: /להנפיק בתאריך/ }).click();
  await dialog().getByText('INV-2026-0002').waitFor();     // the dialog comes back with the fixed date
  await dialog().getByRole('button', { name: 'חזרה לעריכה' }).click();
  await page.getByRole('button', { name: 'מחיקת הטיוטה' }).click();
  await dialog().getByRole('button', { name: 'מחיקה' }).click();
  await page.waitForURL(/#\/docs$/);
});

await step('quote: issue, convert to an invoice draft with the same lines', async () => {
  await page.goto(`${APP}#/new?client=${ids.client}&kind=quote`);
  await page.getByRole('button', { name: 'המשך' }).click();
  await page.waitForURL(/#\/doc\//);
  await page.fill('#d-he-0', 'סרטון השקה');
  await page.fill('#d-p-0', '3500');
  await page.locator('#issue').click();
  await dialog().getByRole('button', { name: 'הנפקה' }).click();
  await numbered('QUO-2026-0001');
  await page.getByRole('button', { name: /להפוך לחשבון/ }).click();
  await page.locator('#issue').waitFor();
  assert.equal(await page.inputValue('#d-he-0'), 'סרטון השקה');
  assert.equal(await page.inputValue('#d-p-0'), '3500.00');
});

await step('the editor saves by itself, also when leaving at once', async () => {
  await page.fill('#d-he-0', 'סרטון השקה, גרסה 2');
  const back = page.url();
  await page.getByRole('link', { name: 'לקוחות' }).first().click();
  await page.waitForURL(/#\/clients$/);
  await page.goto(back);
  await page.locator('#d-he-0').waitFor();
  assert.equal(await page.inputValue('#d-he-0'), 'סרטון השקה, גרסה 2');
});

await step('a failed save keeps the text, a retry never doubles a line, typing during a save is kept', async () => {
  await page.route('**/rest/v1/rpc/save_draft', (x) => x.abort());
  await page.getByRole('button', { name: '+ שורה' }).click();
  await page.fill('#d-he-1', 'שורה שנייה');
  await page.fill('#d-p-1', '200');
  await page.locator('#save-state', { hasText: 'אין חיבור' }).waitFor();
  await page.unroute('**/rest/v1/rpc/save_draft');
  // The answer is lost although the save arrived.
  let lost = 0;
  await page.route('**/rest/v1/rpc/save_draft', async (x) => { if (lost++ === 0) { await x.fetch(); await x.abort(); } else await x.continue(); });
  await page.fill('#d-p-1', '210');
  await page.locator('#save-state', { hasText: 'אין חיבור' }).waitFor();
  await page.fill('#d-p-1', '220');
  await savedState();
  await page.unroute('**/rest/v1/rpc/save_draft');
  await page.route('**/rest/v1/rpc/save_draft', async (x) => { await new Promise((ok) => setTimeout(ok, 900)); await x.continue(); });
  await page.fill('#d-p-1', '300');
  await page.locator('#save-state', { hasText: 'שומר' }).waitFor();
  await page.fill('#d-p-1', '9999');
  await savedState();
  await page.unroute('**/rest/v1/rpc/save_draft');
  await page.reload();
  await page.locator('#d-p-1').waitFor();
  assert.equal(await page.locator('.item').count(), 2);
  assert.equal(await page.inputValue('#d-p-1'), '9999.00');
  await page.getByRole('button', { name: 'מחיקת שורה 2' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'd-he-0', 'focus stays in the list');
  await savedState();
});

await step('an English document stops at a line without English', async () => {
  await page.locator('.seg label', { hasText: 'English' }).click();
  await page.locator('#issue').click();
  await page.locator('.field-err', { hasText: 'חסר תיאור באנגלית בשורה 1' }).waitFor();
  await page.locator('.seg label', { hasText: 'עברית' }).click();
  await savedState();
});

await step('phone preview: the way back is reachable and returns to the same place', async () => {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => scrollTo(0, 300));
  // Playwright may scroll the button into view before it clicks: the place to come back to is where the click happened.
  await page.evaluate(() => { document.querySelector('#toggle-preview').addEventListener('click', () => { window.clickY ??= scrollY; }, { capture: true }); });
  await page.click('#toggle-preview');
  const y = await page.evaluate(() => window.clickY);
  await page.waitForTimeout(300);
  assert.ok(await page.evaluate(() => { const b = document.querySelector('#toggle-preview'), r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), 'the button is covered');
  await page.click('#toggle-preview');
  await page.waitForTimeout(400);
  const back = await page.evaluate(() => scrollY);
  assert.ok(Math.abs(back - y) < 3, `was ${y}, back at ${back}`);
  await page.setViewportSize(size);
});

await step('a note in the other language never reaches the paper', async () => {
  const html = await page.evaluate(async () => {
    const { renderDocument } = await import('./js/document.js');
    const base = { kind: 'quote', status: 'issued', number: 'QUO-2026-0009', currency: 'ILS', items: [], snapshot: {} };
    return [renderDocument({ ...base, lang: 'he', notes_en: 'Thank you' }), renderDocument({ ...base, lang: 'en', notes_he: 'תודה רבה' })];
  });
  assert.ok(!html[0].includes('Thank you') && !html[1].includes('תודה רבה'));
});

await step('two windows: Escape never deletes what was typed', async () => {
  await savedState();
  const url = page.url();
  const p2 = await ctx.newPage();
  await p2.goto(url);
  await p2.locator('#d-p-0').waitFor();
  await page.fill('#d-p-0', '1111');
  await savedState();
  await p2.fill('#d-p-0', '9999');
  await p2.locator('#save-state', { hasText: 'חלון אחר' }).waitFor();
  p2.on('dialog', (d) => d.accept());
  await p2.reload();
  await p2.locator('dialog[open]').waitFor();
  await p2.keyboard.press('Escape');
  await p2.locator('dialog[open]').getByRole('button', { name: 'להשתמש בשינויים שלי' }).click();
  await p2.locator('#save-state', { hasText: /^נשמר$/ }).waitFor();
  assert.equal(await p2.inputValue('#d-p-0'), '9999');
  await p2.close();
  await page.reload();
  await page.locator('#d-p-0').waitFor();
  assert.equal(await page.inputValue('#d-p-0'), '9999.00');
});

await step('edit the price of a sent quote: version 2, same number, version 1 marked replaced', async () => {
  await page.goto(`${APP}#/new?client=${ids.client}`);
  await page.getByRole('button', { name: 'המשך' }).click();
  await page.fill('#d-he-0', 'סרטון תדמית');
  await page.fill('#d-p-0', '5700');
  await page.locator('#issue').click();
  await dialog().getByRole('button', { name: 'הנפקה' }).click();
  await numbered('QUO-2026-0002');
  const v1 = idFromUrl();
  // Pressing "edit" and leaving without a change leaves nothing behind.
  await page.getByRole('button', { name: 'עריכת ההצעה' }).click();
  await page.locator('#d-p-0').waitFor();
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'd-p-0', 'the price is ready for typing');
  assert.equal(await page.evaluate(() => getSelection().toString() || document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd)), '5700.00');
  const v2draft = idFromUrl();
  await page.goto(`${APP}#/docs/draft`);
  await page.locator('.rows .row').first().waitFor();
  assert.equal(await page.locator(`.rows a[href*="${v2draft}"]`).count(), 0, 'no empty version stays');
  await page.goto(`${APP}#/doc/${v1}`);
  await page.frameLocator('.doc-preview iframe').locator('[data-line="0"]').click();
  await page.locator('#d-p-0').waitFor();
  await page.waitForTimeout(200);
  await page.keyboard.type('5200');
  await page.getByRole('button', { name: 'שמירת גרסה 2' }).click();
  await dialog().getByText('₪5,700.00').waitFor();
  await dialog().getByText('₪5,200.00').waitFor();
  await page.screenshot({ path: `${OUT}/app-quote-v2-confirm.png` });
  await dialog().getByRole('button', { name: 'שמירת גרסה 2' }).click();
  await numbered('QUO-2026-0002');
  await page.locator('.page-head .eyebrow', { hasText: 'גרסה' }).waitFor();
  await page.goto(`${APP}#/doc/${v1}`);
  await page.locator('.notice', { hasText: 'גרסה חדשה יותר' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /עריכת|להפוך/ }).count(), 0);
});

await step('signed out in the middle: the text waits on the device and comes back', async () => {
  await page.goto(`${APP}#/docs/draft`);
  await page.locator('.rows a').first().click();
  await page.locator('#d-he-0').waitFor();
  const url = page.url();
  await page.route('**/rest/v1/rpc/save_draft', (x) => x.abort());
  await page.fill('#d-he-0', 'נכתב לפני הניתוק');
  await page.evaluate(async () => (await import('./js/auth.js')).signOut());
  await page.getByText('מה שכתבת נשמר במכשיר הזה').waitFor();
  await page.unroute('**/rest/v1/rpc/save_draft');
  await signIn(page);
  await page.goto(url);
  await page.locator('#d-he-0').waitFor();
  assert.equal(await page.inputValue('#d-he-0'), 'נכתב לפני הניתוק');
  await savedState();
});

ids.draft = idFromUrl();
await step('documents list filters by kind and drafts', async () => {
  await page.goto(`${APP}#/docs/receipt`);
  await page.locator('.rows .row', { hasText: 'REC-2026-0001' }).waitFor();
  assert.equal(await page.locator('.rows .row').count(), 1);
  await page.goto(`${APP}#/docs/draft`);
  assert.equal(await page.locator('.rows .row').count(), 1, 'one draft: the converted quote');
});

await step('dashboard: received this month, open balance, backup banner, backup clears it', async () => {
  await page.goto(`${APP}#/`);
  await page.locator('.kpi', { hasText: 'פתוח לגבייה' }).getByText('₪1,300.00').waitFor();
  await page.locator('.banner').waitFor();
  await page.screenshot({ path: `${OUT}/app-dashboard-desktop.png` });
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'גיבוי עכשיו' }).click();
  const file = await dl;
  const backup = JSON.parse(readFileSync(await file.path(), 'utf8'));
  assert.equal(backup.format, 'bfain-docs-backup');
  assert.equal(backup.tables.documents.filter((x) => x.status === 'issued').length, 6);
  assert.ok(backup.tables.audit_log.length > 10);
  await toast('הגיבוי ירד');
  await page.goto(`${APP}#/`);
  assert.equal(await page.locator('.banner').count(), 0, 'banner gone after backup');
});

await step('annual CSV: Hebrew headers, BOM, one row per issued document', async () => {
  await page.goto(`${APP}#/export`);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'הורדת CSV' }).click();
  const csv = readFileSync(await (await dl).path(), 'utf8');
  assert.ok(csv.startsWith('﻿מספר,סוג,תאריך,לקוח,סכום,מטבע,סטטוס'));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 7);
  assert.ok(lines.some((l) => l.startsWith('REC-2026-0001,קבלה,') && l.includes('05/10/2026') && l.includes('INV-2026-0001')));
  assert.ok(lines.some((l) => l.startsWith('INV-2026-0001,חשבון לתשלום,') && l.includes(',3600.00,ILS,שולם חלקית')));
});

await step('print by id: the issued invoice prints its frozen snapshot', async () => {
  const p2 = await ctx.newPage();
  await p2.goto(`${APP}print.html?id=${ids.invoice}`);
  await p2.waitForSelector('html[data-ready="1"]');
  await p2.getByText('INV-2026-0001').first().waitFor();
  await p2.getByText('88 Sample Lane, Bangkok 10110, Thailand').waitFor();
  await p2.getByText('No Israeli VAT charged').waitFor();
  assert.equal(await p2.title(), 'INV-2026-0001 · bfain.studio');
  await p2.close();
});

await step('a receipt issued by mistake: cancelled with one question, stops counting, and says so', async () => {
  const [was] = await page.evaluate(async () => { const api = await import('./js/api.js'); return (await api.listDocuments({ limit: 50 })).filter((d) => d.kind === 'receipt' && d.status === 'issued'); });
  await page.goto(`${APP}#/doc/${was.id}`);
  await page.getByRole('button', { name: 'ביטול הקבלה' }).click();
  await dialog().getByText('תפסיק להיספר').waitFor();
  await page.screenshot({ path: `${OUT}/app-void-dialog.png` });
  await dialog().getByRole('button', { name: 'ביטול הקבלה' }).click();
  await page.getByText('הקבלה הזאת בוטלה ולא נספרת').waitFor();
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(await page.locator('#void').count(), 0);
  await page.screenshot({ path: `${OUT}/app-void-done.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${OUT}/app-void-mobile.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
});

await step('no errors in the console', async () => {
  const real = errors.filter((x) => !/favicon|typekit|ERR_FAILED/i.test(x));
  assert.deepEqual(real, [], real.join(' | '));
});

// ---- Screenshots: phone and desktop, light and dark ----
const shots = [
  ['dashboard', '#/'], ['docs', '#/docs'], ['invoice', `#/doc/${ids.invoice}`], ['receipt', `#/doc/${ids.receipt}`],
  ['new', '#/new'], ['draft', `#/doc/${ids.draft}`], ['settings', '#/settings'],
];
for (const [vpName, vp] of [['mobile', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ['desktop', { viewport: { width: 1440, height: 900 } }]]) {
  for (const scheme of ['light', 'dark']) {
    await step(`screens on ${vpName}, ${scheme}: no sideways scroll`, async () => {
      const c = await browser.newContext({ ...vp, colorScheme: scheme, locale: 'he-IL' });
      const p = await c.newPage();
      p.on('pageerror', (e) => errors.push(String(e)));
      await signIn(p);
      for (const [name, hash] of shots) {
        await p.goto(`${APP}${hash}`);
        await p.waitForLoadState('networkidle');
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(400);
        const sw = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(sw <= 0, `${name} scrolls sideways by ${sw}px`);
        await p.screenshot({ path: `${OUT}/app-${name}-${vpName}-${scheme}.png`, fullPage: vpName === 'mobile' });
      }
      await c.close();
    });
  }
}

console.log(`${results.filter((r) => r.startsWith('PASS')).length} of ${results.length} passed`);
await browser.close();
await dev.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
