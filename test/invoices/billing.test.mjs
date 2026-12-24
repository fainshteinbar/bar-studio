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
    assert.equal(r.label_he, i === 1 ? 'מקדמה 1 מתוך 3' : `תשלום ${i} מתוך 3`);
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
