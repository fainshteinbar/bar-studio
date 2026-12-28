// A receipt issued by mistake: it stays as it was, and stops counting everywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, rejects, INSTALL, STRANGER } from './helpers/db.mjs';

const v = (db, id) => db.one('select * from public.void_receipt($1)', [id]);

test('a voided receipt leaves the balance, the lists and the yearly total, and keeps its number', async () => {
  const db = await freshDb();
  const c = await db.client(), inv = await db.issued({ client: c, lines: [[1, 5500]] });
  const r = await db.issue((await db.receipt(inv.id, { amount: 2750 })).id);
  assert.equal((await db.balance(inv.id)).balance, 2750);
  await v(db, r.id); await v(db, r.id);   // twice changes nothing
  const b = await db.balance(inv.id);
  assert.equal(b.balance, 5500); assert.equal(b.paid, 0); assert.equal(b.invoice_status, 'open');
  assert.equal((await db.rows('select * from public.v_received_yearly')).length, 0);
  assert.equal((await db.rows('select * from public.v_received_monthly')).length, 0);
  const row = await db.one('select display_status, display_amount from public.v_documents_recent where id = $1', [r.id]);
  assert.equal(row.display_status, 'cancelled'); assert.equal(Number(row.display_amount), 2750);
  const kept = await db.one('select number, status, amount from public.documents where id = $1', [r.id]);
  assert.deepEqual([kept.number, kept.status, Number(kept.amount)], [r.number, 'issued', 2750]);
  const next = await db.issue((await db.receipt(inv.id, { amount: 550 })).id);
  assert.match(next.number, /0002$/); assert.equal((await db.balance(inv.id)).balance, 4950);
  assert.equal(next.snapshot.balance.paid_before, 0); assert.equal(Number(next.snapshot.balance.open_after), 4950);
  await db.close();
});

test('only the owner, only an issued receipt, never undone', async () => {
  const db = await freshDb();
  const c = await db.client(), inv = await db.issued({ client: c }), d = await db.receipt(inv.id, { amount: 100 });
  await rejects(v(db, d.id), { hint: 'validation' });
  await rejects(v(db, inv.id), { hint: 'validation' });
  const r = await db.issue(d.id);
  await db.with(STRANGER, async (x) => { await rejects(v(x, r.id), {}); assert.equal((await x.rows('select * from public.receipt_voids')).length, 0); });
  await db.with('anon', (x) => rejects(v(x, r.id), {}));
  await rejects(db.rows('insert into public.receipt_voids (id) values ($1)', [r.id]), {});
  await v(db, r.id);
  await rejects(db.rows('delete from public.receipt_voids'), {});
  await db.as('postgres');
  await rejects(db.rows('delete from public.receipt_voids'), { hint: 'locked' });
  await rejects(db.exec('truncate public.receipt_voids'), {});
  assert.equal((await db.rows(`select 1 from public.audit_log where table_name = 'receipt_voids'`)).length, 1);
  await db.exec(INSTALL);   // pasted again: the void is still there
  assert.equal((await db.rows('select 1 from public.receipt_voids')).length, 1);
  await db.close();
});

test('the payment label counts only receipts that stand', async () => {
  const db = await freshDb();
  const c = await db.client(), p = await db.project(c, { terms: '50/50' }), inv = await db.issued({ client: c, project: p, lines: [[1, 3000]] });
  const a = await db.issue((await db.receipt(inv.id, { amount: 1500 })).id); assert.equal(a.label_he, 'מקדמה 1 מתוך 2');
  await v(db, a.id);
  assert.equal((await db.receipt(inv.id, { amount: 300 })).label_he, 'מקדמה 1 מתוך 2');
  await db.close();
});
