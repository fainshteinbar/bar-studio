// End-to-end test of saved services, discount, stages, payment details and messages in the documents app in Google Chrome, against the local Supabase stand-in
// (scripts/invoices-dev-server.mjs: same install.sql on pglite). Nothing here reaches production.
//   node scripts/invoices-e2e-billing.mjs    -> pass/fail list; screenshots in shots-local/invoices/app-*.png
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { startDevServer } from './invoices-dev-server.mjs';

const PORT = Number(process.env.PORT || 4183);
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
    await page?.screenshot({ path: `${OUT}/app-billing-fail-${results.length}.png` }).catch(() => {});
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

await step('sign in and one invented client', async () => {
  await signIn(page);
  ids.client = await page.evaluate(async () => (await (await import('./js/api.js')).saveClient({ display_name: 'לקוח לדוגמה', contact: 'דנה לוי' })).id);
});

await step('payment details and a client phone are typed once', async () => {
  await page.goto(`${APP}#/settings`);
  await page.fill('#s-payment_details_he', 'בנק: דוגמה\nחשבון: 000000');
  await page.click('#save');
  await toast('ההגדרות נשמרו');
  await page.goto(`${APP}#/clients/${ids.client}`);
  await page.fill('#c-phone', '050-000-0000');
  await page.click('#save');
  await toast('נשמר.');
});

await step('a saved service fills the text and the price; a line can be saved from a document', async () => {
  await page.goto(`${APP}#/services`);
  await page.click('#add');
  await page.fill('#sv-he', 'סרטון 30 שניות');
  await dialog().getByRole('button', { name: 'שמירה' }).click();
  await dialog().getByText('חסר מחיר').waitFor();
  await page.fill('#sv-price', '4500');
  await page.press('#sv-price', 'Enter');
  await page.locator('.picks .row', { hasText: '4,500.00' }).waitFor();
  await page.goto(`${APP}#/new?client=${ids.client}&kind=quote`);
  await page.getByRole('button', { name: 'המשך' }).click();
  await page.locator('#d-he-0').waitFor();
  await page.click('#services');
  await dialog().locator('[data-pick]', { hasText: 'סרטון 30 שניות' }).click();
  await page.waitForFunction(() => document.querySelector('#d-p-0').value === '4500.00');
  assert.equal(await page.inputValue('#d-he-0'), 'סרטון 30 שניות');
  assert.equal(await page.locator('.item').count(), 1, 'the empty line was filled, not a second one added');
  await page.click('#add-line');
  await page.fill('#d-he-1', 'גרסה לסטורי');
  await page.fill('#d-p-1', '500');
  await page.click('#services');
  await dialog().locator('[data-keep]', { hasText: 'גרסה לסטורי' }).click();
  await dialog().getByText('נשמר', { exact: true }).waitFor();
  await dialog().getByRole('button', { name: 'סגירה' }).click();
  assert.equal(await page.locator('.item').count(), 2);
});

await step('discount and stages: the editor, the paper and the database agree', async () => {
  await page.click('#add-discount');
  await page.fill('#f-disc', '100');
  await page.locator('#save-state', { hasText: 'פחות מ־100' }).waitFor();
  await page.fill('#f-disc', '10');
  assert.match(await page.locator('#sum').innerText(), /4,500\.00/);
  await page.selectOption('#f-split', 'other');
  await page.fill('#f-split-own', '50/40');
  await page.locator('#save-state', { hasText: 'להסתכם ב־100' }).waitFor();
  await page.selectOption('#f-split', '50/50');
  await savedState();
  const paper = page.frameLocator('.doc-preview iframe');
  await paper.locator('.before', { hasText: '5,000.00' }).waitFor({ state: 'attached' });
  await paper.locator('.stages', { hasText: '2,250.00' }).waitFor({ state: 'attached' });
  await page.locator('#issue').click();
  await dialog().getByText('₪4,500.00').waitFor();
  await dialog().getByRole('button', { name: 'הנפקה' }).click();
  await page.locator('#convert').waitFor();
  ids.staged = idFromUrl();
});

await step('the advance invoice makes itself, then the balance, then nothing is left to bill', async () => {
  for (const [name, part] of [[/חשבון מקדמה/, 1], [/חשבון על היתרה/, 2]]) {
    await page.goto(`${APP}#/doc/${ids.staged}`);
    await page.getByRole('button', { name }).click();
    await page.locator('#issue').waitFor();
    assert.equal(await page.inputValue('#d-p-0'), '2250.00');
    assert.match(await page.inputValue('#d-he-0'), part === 1 ? /^מקדמה, 50%/ : /^יתרה, 50%/);
    await page.locator('#issue').click();
    await dialog().getByRole('button', { name: 'הנפקה' }).click();
    await page.locator('#remind').waitFor();
    const paper = page.frameLocator('.doc-preview iframe').locator('.pay');
    assert.match(await paper.innerText(), /בנק: דוגמה/);
    ids[`stage${part}`] = idFromUrl();
  }
  await page.goto(`${APP}#/doc/${ids.staged}`);
  await page.locator('#plan').waitFor();
  assert.equal(await page.locator('#plan a').count(), 2);
  assert.equal(await page.locator('#convert').count(), 0);
});

await step('send and remind: the right words, the right number, and a log that says only what is known', async () => {
  await page.goto(`${APP}#/doc/${ids.stage1}`);
  await page.click('#remind');
  const text = await page.inputValue('#msg');
  assert.match(text, /₪2,250/);
  assert.ok(!text.includes('000000'), 'bank details stay in the document');
  await page.fill('#msg', 'שלום & תודה');
  const wa = new URL(await page.getAttribute('#via-whatsapp', 'href'));
  assert.equal(wa.pathname, '/972500000000');
  assert.equal(wa.searchParams.get('text'), 'שלום & תודה');
  assert.match(await page.getAttribute('#via-email', 'href'), /^mailto:/);
  await page.route('https://wa.me/**', (x) => x.fulfill({ body: 'ok' }));
  await ctx.route('https://wa.me/**', (x) => x.fulfill({ body: 'ok' }));
  const [pop] = await Promise.all([page.waitForEvent('popup'), page.click('#via-whatsapp')]);
  await pop.close();
  await page.locator('#msg-log', { hasText: 'תזכורת' }).waitFor({ state: 'attached' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await dialog().getByRole('button', { name: 'העתקה' }).click();
  await toast('ההודעה הועתקה');
  assert.ok(await page.locator('dialog[open] .toast', { hasText: 'ההודעה הועתקה' }).count(), 'a screen reader hears the message too');
  assert.ok(await page.evaluate(() => { const r = document.querySelector('.toast').getBoundingClientRect(); return document.querySelector('.toasts').matches(':popover-open') && r.bottom <= innerHeight && r.top > 0; }), 'the message is above the dialog');
  await dialog().getByRole('button', { name: 'סגירה' }).click();
  await page.click('#send');
  assert.match(await dialog().locator('#msg').inputValue(), /מצורף החשבון INV-/);
  await page.keyboard.press('Escape');
});

await step('the way back: from an invoice to its quote, and lists that say what is still to bill', async () => {
  await page.goto(`${APP}#/doc/${ids.stage1}`);
  await page.locator('#from a').click();
  await page.locator('#plan').waitFor();
  assert.equal(idFromUrl(), ids.staged);
  await page.click('#duplicate');
  await page.locator('#issue').waitFor();
  await page.locator('#issue').click();
  await dialog().getByRole('button', { name: 'הנפקה' }).click();
  await page.locator('#convert').click();
  await page.locator('#issue').click();
  await dialog().getByRole('button', { name: 'הנפקה' }).click();
  await page.locator('#from').waitFor();
  await page.goto(`${APP}#/docs/quote`);
  await page.locator('.row .chip', { hasText: 'חויבו 1 מתוך 2' }).waitFor();
});

await step('a new client keeps the kind that was chosen', async () => {
  await page.goto(`${APP}#/new`);
  await page.locator('.segmented label', { hasText: 'חשבון לתשלום' }).click();
  await page.click('#new-client');
  await page.fill('#c-display_name', 'לקוח נוסף');
  await page.click('#save');
  await page.locator('#new-form').waitFor();
  assert.equal(await page.locator('input[name=kind]:checked').inputValue(), 'invoice');
  assert.match(await page.locator('#client option:checked').innerText(), /לקוח נוסף/);
});

await step('what is wrong is written next to the field and read with it', async () => {
  const wrong = async (sel, text) => {
    const f = page.locator(sel);
    assert.equal(await f.getAttribute('aria-invalid'), 'true');
    assert.ok(await f.evaluate((x) => x === document.activeElement));
    assert.match(await f.evaluate((x) => x.getAttribute('aria-describedby').split(' ').map((i) => document.getElementById(i).textContent).join(' ')), text);
  };
  await page.goto(`${APP}#/settings`);
  await page.fill('#settings-form [name=default_due_days]', 'x');
  await page.click('#save');
  await wrong('[name=default_due_days]', /בין 0 ל־365/);
  await page.fill('#settings-form [name=default_due_days]', '14');
  assert.equal(await page.locator('[name=default_due_days]').getAttribute('aria-invalid'), null);
  await page.click('#save');
  await toast('ההגדרות נשמרו');
  await page.goto(`${APP}#/projects/new`);
  await page.locator('#p-desc').waitFor();
  await page.click('#save');
  await wrong('#p-desc', /חסר תיאור/);
  await page.goto(`${APP}#/docs`);
  await page.fill('.search', 'אין כזה');
  await page.locator('#found', { hasText: 'לא נמצא מסמך' }).waitFor({ state: 'attached' });
  await page.fill('.search', '');
});

await step('a slow page never replaces the one he moved to, and "back" returns to the same place', async () => {
  await page.goto(`${APP}#/docs`);
  await page.locator('.row').first().waitFor();
  await page.setViewportSize({ width: 390, height: 420 });
  await page.evaluate(() => scrollTo(0, 220));
  const y = await page.evaluate(() => scrollY);
  assert.ok(y > 100);
  await page.evaluate((id) => { location.hash = `#/doc/${id}`; }, ids.stage1);
  await page.locator('#from').waitFor();
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.goBack();
  await page.locator('.row').first().waitFor();
  await page.waitForFunction((want) => Math.abs(scrollY - want) < 3, y, { timeout: 3000 });
  await page.setViewportSize({ width: 1440, height: 900 });
  const late = async (r) => { await new Promise((ok) => setTimeout(ok, 700)); await r.continue().catch(() => {}); };
  await page.route('**/rest/v1/document_items**', late);
  await page.evaluate((id) => { location.hash = `#/doc/${id}`; }, ids.stage1);
  await page.waitForTimeout(150);
  assert.ok(await page.locator('.row').first().isVisible(), 'the open page stays while the next one loads');
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.locator('#settings-form').waitFor();
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('#settings-form').count(), 1);
  assert.equal(await page.locator('.doc-layout').count(), 0);
  assert.equal(await page.locator('#view').count(), 1);
  await page.unroute('**/rest/v1/document_items**', late);
});

await step('no script errors along the way', async () => { assert.deepEqual(errors, []); });

console.log(`${results.filter((r) => r.startsWith('PASS')).length} of ${results.length} passed`);
await browser.close();
await dev.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
