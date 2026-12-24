// Saved services, discount, payment in stages, payment details and the message log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, rejects, STRANGER } from './helpers/db.mjs';

const issue = (db, id) => db.one('select * from public.issue_document($1)', [id]);
const convert = (db, id) => db.one('select * from public.convert_quote_to_invoice($1)', [id]);
const set = (db, id, sql) => db.rows(`update public.documents set ${sql} where id = $1`, [id]);

test('discount: percent and amount, rounded once, carried to a version and to the invoice, never below zero', async () => {
  const db = await freshDb();
  const c = await db.client();
  const q = await db.draft({ client: c, kind: 'quote', lines: [[1, 4500], [2, 600.55]] });   // 5701.10
  await set(db, q, `discount_type = 'percent', discount_value = 7.5`);                         // 427.58
  assert.equal(Number((await db.one('select display_amount a from public.v_documents_recent where id = $1', [q])).a), 5273.52);
  assert.equal(Number((await db.one('select public.issue_preview($1) p', [q])).p.amount), 5273.52);
  assert.equal(Number((await issue(db, q)).amount), 5273.52);
  const v2 = await db.one('select * from public.revise_quote($1)', [q]);
  assert.equal(Number(v2.discount_value), 7.5);
  const inv = await convert(db, q);
  assert.equal(Number((await issue(db, inv.id)).amount), 5273.52);
  const all = await db.draft({ client: c, lines: [[1, 100]] });
  await set(db, all, `discount_type = 'amount', discount_value = 100`);
  await rejects(issue(db, all), { hint: 'discount' });
  await set(db, all, `discount_value = 40`);
  assert.equal(Number((await issue(db, all)).amount), 60);
  const bad = await db.draft({ client: c });
  for (const s of [`discount_type = 'percent', discount_value = 100`, `discount_type = 'percent'`, `discount_value = 5`, `discount_type = 'amount', discount_value = -5`]) {
    await rejects(set(db, bad, s), {});
  }
  await db.close();
});

test('payment in stages: one invoice per stage, in order, adding up to the quote to the agora', async () => {
  const db = await freshDb();
  const c = await db.client();
  const q = await db.draft({ client: c, kind: 'quote', lines: [[1, 1000.01]] });
  for (const bad of ['50/40', '100', '0/100', 'x', '50/50/']) await rejects(set(db, q, `payment_split = '${bad}'`), {});
  await set(db, q, `payment_split = '33/33/34'`);
  const sent = await issue(db, q);
  const amounts = [];
  for (const [i, word] of [[1, 'מקדמה, 33%'], [2, 'תשלום 2 מתוך 3, 33%'], [3, 'יתרה, 34%']]) {
    const d = await convert(db, q);
    assert.equal((await convert(db, q)).id, d.id, 'pressing twice returns to the same draft');
    assert.equal(d.part, i);
    const line = await db.one('select description_he, description_en from public.document_items where document_id = $1', [d.id]);
    assert.ok(line.description_he.startsWith(`${word} מהצעת מחיר ${sent.number}: `), line.description_he);
    assert.equal(line.description_en, null);
    const done = await issue(db, d.id);
    amounts.push(Number(done.amount));
    const st = await db.one('select * from public.v_quote_status where id = $1', [q]);
    assert.equal(st.quote_status, 'accepted'); assert.equal(st.invoices_issued, i);
    const r = await db.one(`select * from public.create_receipt_from_invoice($1, $2, 'bank_transfer', '2026-12-24')`, [done.id, done.amount]);
    assert.equal(r.label_he, ['מקדמה', 'תשלום 2 מתוך 3', 'יתרה'][i - 1]);
  }
  assert.deepEqual(amounts, [330, 330, 340.01]);
  await rejects(convert(db, q), { hint: 'quote_accepted' });
  await rejects(db.one('select * from public.revise_quote($1)', [q]), { hint: 'quote_accepted' });
  await rejects(set(db, await db.draft({ client: c }), `payment_split = '50/50'`), {});
  await db.close();
});

test('a changed first stage: the last invoice takes what is left; nothing left means no invoice', async () => {
  const db = await freshDb();
  const c = await db.client();
  for (const [first, last] of [[700, 300], [1000, null]]) {
    const q = await db.draft({ client: c, kind: 'quote', lines: [[1, 1000]] });
    await set(db, q, `payment_split = '50/50'`);
    await issue(db, q);
    const a = await convert(db, q);
    await db.rows('update public.document_items set unit_price = $2 where document_id = $1', [a.id, first]);
    await issue(db, a.id);
    if (last === null) await rejects(convert(db, q), { hint: 'quote_accepted' });
    else assert.equal(Number((await issue(db, (await convert(db, q)).id)).amount), last);
  }
  await db.close();
});

test('payment details are frozen on invoices only', async () => {
  const db = await freshDb();
  const c = await db.client();
  await db.rows(`update public.settings set payment_details_he = 'בנק: דוגמה', payment_details_en = 'Bank: Sample'`);
  const inv = await db.issued({ client: c, issue_date: '2026-12-01' });
  assert.equal(inv.snapshot.payment_details_he, 'בנק: דוגמה'); assert.equal(inv.snapshot.payment_details_en, 'Bank: Sample');
  assert.equal((await db.issued({ client: c, kind: 'quote', issue_date: '2026-12-01' })).snapshot.payment_details_he, null);
  await db.rows(`update public.settings set payment_details_he = 'אחר'`);
  assert.equal((await db.one('select snapshot from public.documents where id = $1', [inv.id])).snapshot.payment_details_he, 'בנק: דוגמה');
  await db.close();
});

test('services and the message log: the owner only; the log cannot be edited', async () => {
  const db = await freshDb();
  const c = await db.client();
  const inv = await db.issued({ client: c, issue_date: '2026-12-01' });
  await db.rows(`insert into public.services (name_he, unit_price) values ('סרטון', 4500)`);
  await rejects(db.rows(`insert into public.services (name_he, unit_price) values (' ', 1)`), {});
  await db.rows(`insert into public.document_messages (document_id, purpose, channel) values ($1, 'send', 'whatsapp')`, [inv.id]);
  await rejects(db.rows(`update public.document_messages set channel = 'email'`), {});
  await rejects(db.rows('delete from public.document_messages'), {});
  await db.with(STRANGER, async () => {
    assert.equal((await db.rows('select * from public.services')).length, 0);
    assert.equal((await db.rows('select * from public.document_messages')).length, 0);
    await rejects(db.rows(`insert into public.services (name_he, unit_price) values ('x', 1)`), {});
  });
  await rejects(db.with('anon', () => db.rows('select * from public.services')), {});
  await db.close();
});

test('no stage bills more than what is left, and a cancelled stage can be billed again', async () => {
  const db = await freshDb();
  const c = await db.client();
  const { billingPlan } = await import('../../invoices/js/format.js');
  const quote = async (split, sum = 1000) => { const q = await db.draft({ client: c, kind: 'quote', lines: [[1, sum]] }); await set(db, q, `payment_split = '${split}'`); await issue(db, q); return q; };
  const active = (q) => db.rows('select x.part, x.amount from public.documents x join public.v_invoice_balances b on b.id = x.id where x.source_id = $1 and b.invoice_status <> $2', [q, 'cancelled']);
  const bill = async (q, split, change) => {
    const planned = billingPlan(1000, split, await active(q)).next;
    const d = await convert(db, q);
    assert.equal(planned.part, d.part);
    if (change) await db.rows('update public.document_items set unit_price = $2 where document_id = $1', [d.id, change]);
    const done = await issue(db, d.id);
    if (!change) assert.equal(Number(done.amount), planned.amount, 'the screen and the database agree');
    return done;
  };
  const a = await quote('30/40/30');
  await bill(a, '30/40/30', 900);
  assert.equal(Number((await bill(a, '30/40/30')).amount), 100);
  await rejects(convert(db, a), { hint: 'quote_accepted' });
  assert.equal(billingPlan(1000, '30/40/30', await active(a)).next, null);

  const b = await quote('50/50');
  const first = await bill(b, '50/50');
  await bill(b, '50/50');
  const cn = await db.draft({ kind: 'credit_note', client: c, parent: first.id, lines: [[1, 500]] });
  await issue(db, cn);
  const copy = await db.one('select * from public.duplicate_document($1)', [first.id]);
  assert.equal(copy.source_id, b); assert.equal(copy.part, 1);
  assert.equal((await convert(db, b)).id, copy.id, 'the copy is the same draft the quote opens');
  await issue(db, copy.id);
  await rejects(convert(db, b), { hint: 'quote_accepted' });
  assert.equal(Number((await db.one('select billed from public.v_quote_status where id = $1', [b])).billed), 1000);
  await db.close();
});

test('an invoice draft of a replaced quote, or in another currency, is refused', async () => {
  const db = await freshDb();
  const c = await db.client();
  const q = await db.issued({ kind: 'quote', client: c, issue_date: '2026-12-01' });
  const inv = await convert(db, q.id);
  await set(db, inv.id, `currency = 'USD'`);
  await rejects(issue(db, inv.id), { hint: 'quote_currency' });
  await set(db, inv.id, `currency = 'ILS'`);
  await issue(db, (await db.one('select * from public.revise_quote($1)', [q.id])).id);
  await rejects(issue(db, inv.id), { hint: 'quote_replaced' });
  await db.close();
});

test('a copy made before the invoice was cancelled still counts for its quote', async () => {
  const db = await freshDb();
  const c = await db.client(); const other = await db.client('Other');
  const copyOf = (id) => db.one('select * from public.duplicate_document($1)', [id]);
  const cancel = async (inv) => issue(db, await db.draft({ kind: 'credit_note', client: c, parent: inv.id, lines: [[1, Number(inv.amount)]] }));
  for (const split of [null, '50/50']) {
    const quote = async () => { const q = await db.draft({ client: c, kind: 'quote', lines: [[1, 1000]] }); if (split) await set(db, q, `payment_split = '${split}'`); await issue(db, q); return q; };
    const billed = async (q) => Number((await db.one('select billed from public.v_quote_status where id = $1', [q])).billed);
    const each = split ? 500 : 1000;
    // the copy is issued and stands in place of the cancelled one
    const q = await quote();
    const a = await issue(db, (await convert(db, q)).id);
    const copy = await copyOf(a.id);
    const template = await copyOf(a.id);
    await cancel(a);
    await issue(db, copy.id);
    assert.equal(await billed(q), each);
    if (split) assert.equal((await convert(db, q)).part, 2); else await rejects(convert(db, q), { hint: 'quote_accepted' });
    // a copy for another client is another deal
    await set(db, template.id, `client_id = '${other}', project_id = null`);
    await issue(db, template.id);
    assert.equal(await billed(q), each);
    // the quote was billed again first: the old copy is refused
    const q2 = await quote();
    const b = await issue(db, (await convert(db, q2)).id);
    const late = await copyOf(b.id);
    await cancel(b);
    await issue(db, (await convert(db, q2)).id);
    await rejects(issue(db, late.id), { hint: 'quote_accepted' });
    assert.equal(await billed(q2), each);
    assert.equal((await db.rows('select * from public.v_quote_invoices where quote_id = $1', [q2])).length, 1);
  }
  await db.with(STRANGER, async () => assert.equal((await db.rows('select * from public.v_quote_invoices')).length, 0));
  await db.close();
});

test('messages say only what is true', async () => {
  const { messageText, waNumber } = await import('../../invoices/js/message.js');
  const inv = { kind: 'invoice', number: 'INV-1', currency: 'ILS', amount: 5200, lang: 'he', snapshot: { client: { contact: 'דנה לוי' } } };
  const remind = (due, lang = 'he') => messageText({ ...inv, due_date: due, lang }, { purpose: 'reminder', tone: 'firm', balance: 100 });
  assert.match(remind('2099-01-07'), /לתשלום עד 07\.01\.2099/); assert.match(remind('2020-01-07'), /היה 07\.01\.2020/);
  assert.match(remind('2099-01-07', 'en'), /, due on 7 Jan 2099/);
  assert.match(messageText(inv, { purpose: 'send', balance: 2600 }), /נשאר לתשלום: ₪2,600/);
  assert.match(messageText(inv, { purpose: 'send', balance: 0 }), /שולם במלואו/);
  const q = { ...inv, kind: 'quote' };
  assert.match(messageText(q, { purpose: 'send', status: 'open' }), /לאשר/); assert.doesNotMatch(messageText(q, { purpose: 'send', status: 'accepted' }), /לאשר/);
  for (const lang of ['he', 'en']) {
    assert.doesNotMatch(messageText({ ...inv, lang }, { purpose: 'send', balance: 0, status: 'cancelled' }), /שולם במלואו|paid in full/);
    assert.doesNotMatch(messageText({ ...q, lang, valid_until: '2020-01-01' }, { purpose: 'send', status: 'expired' }), /בתוקף|valid until/);
  }
  for (const p of ['050-123-4567', '+972 50 123 4567', '+972 (0)50-123-4567', '00972501234567']) assert.equal(waNumber(p), '972501234567');
});
