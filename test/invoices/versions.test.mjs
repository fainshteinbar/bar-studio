// Language per document, and new versions of a quote that was already sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, rejects, INSTALL } from './helpers/db.mjs';

const revise = (db, id) => db.one('select * from public.revise_quote($1)', [id]);
const issue = (db, id) => db.one('select * from public.issue_document($1)', [id]);

test('a new version keeps the number, the sent one stays untouched, the counter does not move', async () => {
  const db = await freshDb();
  const c = await db.client();
  const q1 = await db.issued({ kind: 'quote', client: c, issue_date: '2026-10-10', lines: [[1, 4500], [2, 600]] });
  const v2 = await revise(db, q1.id);
  assert.equal(v2.status, 'draft'); assert.equal(v2.revision, 2); assert.equal(v2.number, null);
  assert.equal((await revise(db, q1.id)).id, v2.id, 'pressing edit twice returns to the same draft');
  await db.rows('update public.document_items set unit_price = 4000 where document_id = $1 and position = (select min(position) from public.document_items where document_id = $1)', [v2.id]);
  await db.rows(`update public.documents set issue_date = '2026-10-12', valid_until = '2099-01-01' where id = $1`, [v2.id]);
  const other = await db.issued({ kind: 'quote', client: c, issue_date: '2026-10-11' });
  assert.equal(other.number, 'QUO-2026-0002');
  const done = await issue(db, v2.id);
  assert.equal(done.number, q1.number); assert.equal(Number(done.amount), 5200);
  assert.equal(done.snapshot.replaces.revision, 1);
  assert.equal(Number((await db.one('select amount from public.documents where id = $1', [q1.id])).amount), 5700);
  assert.equal((await db.one('select quote_status from public.v_quote_status where id = $1', [q1.id])).quote_status, 'replaced');
  assert.equal((await db.one('select quote_status from public.v_quote_status where id = $1', [done.id])).quote_status, 'open');
  assert.equal((await db.issued({ kind: 'quote', client: c, issue_date: '2026-10-13' })).number, 'QUO-2026-0003');
  await rejects(db.rows('select public.convert_quote_to_invoice($1)', [q1.id]), { message: /newer version/ });
  await db.close();
});

test('no new version once the quote became an invoice, and none for an invoice', async () => {
  const db = await freshDb();
  const c = await db.client();
  const q = await db.issued({ kind: 'quote', client: c, issue_date: '2026-10-10' });
  const waiting = await revise(db, q.id);
  const inv = await db.one('select * from public.convert_quote_to_invoice($1)', [q.id]);
  await issue(db, inv.id);
  await rejects(revise(db, q.id), { message: /already became an invoice/ });
  await rejects(issue(db, waiting.id), { message: /already became an invoice/ });
  await rejects(revise(db, inv.id), { message: /Only an issued quote/ });
  await db.close();
});

test('language: new documents start in Hebrew, copies inherit it, both texts are frozen', async () => {
  const db = await freshDb();
  const c = await db.client();
  const q = await db.issued({ kind: 'quote', client: c, issue_date: '2026-10-10' });
  assert.equal(q.lang, 'he');
  assert.equal(q.snapshot.supplier.name_he, 'בר פאינשטיין');
  assert.ok(q.snapshot.footer_text_he && q.snapshot.footer_text && q.snapshot.terms_text_he);
  const d = await db.one('select * from public.duplicate_document($1)', [q.id]);
  await db.rows(`update public.documents set lang = 'en' where id = $1`, [d.id]);
  await issue(db, d.id);
  assert.equal((await db.one('select * from public.convert_quote_to_invoice($1)', [d.id])).lang, 'en');
  await db.close();
});

test('upgrading a live database: issued documents keep both languages, numbers and content; twice is safe', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { STUB, SEED, OWNER, Db } = await import('./helpers/db.mjs');
  const old = readFileSync(new URL('./sql/install_2026-10.sql', import.meta.url), 'utf8');
  const pg = new PGlite(); await pg.exec(STUB); await pg.exec(old); await pg.exec(SEED);
  const db = new Db(pg); await db.as(OWNER);
  const c = await db.client();
  const q = await db.issued({ kind: 'quote', client: c, issue_date: '2026-10-10' });
  const before = JSON.stringify(q.snapshot);
  await db.with('postgres', () => db.exec(INSTALL));
  await db.with('postgres', () => db.exec(INSTALL));
  const after = await db.one('select * from public.documents where id = $1', [q.id]);
  assert.equal(after.lang, 'both'); assert.equal(after.number, q.number); assert.equal(JSON.stringify(after.snapshot), before);
  assert.equal((await db.issued({ kind: 'quote', client: c, issue_date: '2026-10-11' })).lang, 'he');
  const v2 = await issue(db, (await revise(db, q.id)).id);
  assert.equal(v2.number, q.number);
  await db.close();
});

test('saving is one step: a retry never doubles a line, a stale tab and another document are refused', async () => {
  const db = await freshDb();
  const c = await db.client();
  const id = await db.draft({ client: c, kind: 'quote', lines: [[1, 100]] });
  const other = await db.draft({ client: c, lines: [[1, 777]] });
  const [a, b] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  const items = JSON.stringify([{ id: a, description_he: 'א', qty: 1, unit_price: 100 }, { id: b, description_he: 'ב', qty: 2, unit_price: 200 }]);
  const save = (f, it = items, exp = null) => db.one('select * from public.save_draft($1, $2, $3, $4)', [id, JSON.stringify(f), it, exp]);
  const first = await save({ notes_he: 'שלום' });
  await save({}); await save({});
  assert.equal(Number((await db.one('select sum(line_total) s from public.document_items where document_id = $1', [id])).s), 500);
  assert.equal((await db.one('select notes_he from public.documents where id = $1', [id])).notes_he, 'שלום', 'fields that were not sent stay');
  await rejects(save({}, items, '2020-01-01T00:00:00Z'), { hint: 'stale' });
  await rejects(save({}, JSON.stringify([{ id: a, description_he: 'א', qty: 0, unit_price: 1 }])), {});
  assert.equal(Number((await db.one('select count(*) n from public.document_items where document_id = $1', [id])).n), 2, 'a failed save changes nothing');
  const line = (await db.one('select id from public.document_items where document_id = $1', [other])).id;
  await save({}, JSON.stringify([{ id: line, description_he: 'גניבה', qty: 1, unit_price: 1 }]));
  assert.equal(Number((await db.one('select unit_price from public.document_items where id = $1', [line])).unit_price), 777, 'a line of another document is never touched');
  await save({}, items);
  await issue(db, id);
  await rejects(save({}), { hint: 'locked' });
  assert.ok(first);
  await db.close();
});

test('one quote gives one invoice, and a missing translation stops the issue', async () => {
  const db = await freshDb();
  const c = await db.client();
  const q = await db.issued({ kind: 'quote', client: c, issue_date: '2026-10-10' });
  const a = await db.one('select * from public.convert_quote_to_invoice($1)', [q.id]);
  assert.equal((await db.one('select * from public.convert_quote_to_invoice($1)', [q.id])).id, a.id);
  await issue(db, a.id);
  await rejects(db.one('select * from public.convert_quote_to_invoice($1)', [q.id]), { hint: 'quote_accepted' });
  const d = await db.draft({ client: c });
  await db.rows(`update public.documents set lang = 'en' where id = $1`, [d]);
  await db.rows(`update public.document_items set description_en = null where document_id = $1`, [d]);
  await rejects(issue(db, d), { hint: 'lang_missing' });
  await db.rows(`update public.documents set lang = 'both' where id = $1`, [d]);
  await rejects(issue(db, d), { hint: 'lang_missing' });
  await db.close();
});
