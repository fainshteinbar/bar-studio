// Data layer: every read and write the app makes, through supabase-js under the signed-in session.
// All rules (owner only, drafts editable, issued locked, numbering, balances) live in the database;
// this file only asks. Each function returns data or throws the Supabase error ({ code, message, hint }).
import { sb } from './auth.js';

const ok = ({ data, error }) => { if (error) throw error; return data; };
const DOC_FIELDS = ['kind', 'client_id', 'project_id', 'parent_id', 'source_id', 'currency', 'amount', 'issue_date', 'due_date',
  'valid_until', 'payment_method', 'payment_date', 'label_he', 'label_en', 'notes_he', 'notes_en', 'lang',
  'discount_type', 'discount_value', 'payment_split'];
const ITEM_FIELDS = ['position', 'description_he', 'description_en', 'qty', 'unit_price'];
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k] === '' ? null : obj[k]]));

// ---- Settings ----
export const getSettings = async () => ok(await sb.from('settings').select('*').single());
export const saveSettings = async (patch) => ok(await sb.from('settings').update(patch).eq('id', true).select('*').single());
export const markBackup = async () => ok(await sb.rpc('mark_backup'));
export const backupStatus = async () => ok(await sb.from('v_backup_status').select('*').single());

// ---- Clients ----
export const listClients = async () => ok(await sb.from('clients').select('*').order('display_name'));
export const getClient = async (id) => ok(await sb.from('clients').select('*').eq('id', id).single());
export async function saveClient(c) {
  const row = pick(c, ['display_name', 'legal_name', 'identifier', 'contact', 'email', 'address', 'notes', 'lang', 'phone']);
  return c.id
    ? ok(await sb.from('clients').update(row).eq('id', c.id).select('*').single())
    : ok(await sb.from('clients').insert(row).select('*').single());
}
export const deleteClient = async (id) => ok(await sb.from('clients').delete().eq('id', id));

// ---- Saved services ----
export const listServices = async () => ok(await sb.from('services').select('*').order('name_he'));
export async function saveService(s) {
  const row = pick(s, ['name_he', 'name_en', 'unit_price', 'currency']);
  return s.id
    ? ok(await sb.from('services').update(row).eq('id', s.id).select('*').single())
    : ok(await sb.from('services').insert(row).select('*').single());
}
export const deleteService = async (id) => ok(await sb.from('services').delete().eq('id', id));

// ---- Messages to clients: what was opened from the app ----
export const listMessages = async (id) => ok(await sb.from('document_messages').select('*').eq('document_id', id).order('at', { ascending: false }));
export const logMessage = async (id, purpose, channel) => ok(await sb.from('document_messages').insert({ document_id: id, purpose, channel }).select('*').single());

// ---- Projects ----
export const listProjects = async () => ok(await sb.from('projects').select('*').order('created_at', { ascending: false }));
export const getProject = async (id) => ok(await sb.from('projects').select('*').eq('id', id).single());
export async function saveProject(p) {
  const row = pick(p, ['client_id', 'description', 'total', 'currency', 'payment_terms']);
  return p.id
    ? ok(await sb.from('projects').update(row).eq('id', p.id).select('*').single())
    : ok(await sb.from('projects').insert(row).select('*').single());
}
export const deleteProject = async (id) => ok(await sb.from('projects').delete().eq('id', id));

// ---- Documents ----
export async function listDocuments({ kind, status, clientId, projectId, overdue, limit } = {}) {
  let q = sb.from('v_documents_recent').select('*');
  if (kind) q = q.eq('kind', kind);
  if (status) q = q.eq('status', status);
  if (clientId) q = q.eq('client_id', clientId);
  if (projectId) q = q.eq('project_id', projectId);
  if (overdue) q = q.eq('is_overdue', true);
  if (limit) q = q.limit(limit);
  return ok(await q);
}
export const getDocument = async (id) => ok(await sb.from('documents').select('*').eq('id', id).single());
export const getItems = async (id) => ok(await sb.from('document_items').select('*').eq('document_id', id).order('position'));
export const childDocuments = async (invoiceId) =>
  ok(await sb.from('v_documents_recent').select('*').eq('parent_id', invoiceId));
export const invoiceBalance = async (id) => ok(await sb.from('v_invoice_balances').select('*').eq('id', id).maybeSingle());
export const quoteStatus = async (id) => ok(await sb.from('v_quote_status').select('*').eq('id', id).maybeSingle());

// The invoices of a quote: those that count (issued, not cancelled), each with its balance, and the drafts that wait.
export async function quoteInvoices(id) {
  const [active, drafts] = await Promise.all([
    sb.from('v_quote_invoices').select('*').eq('quote_id', id).then(ok),
    sb.from('documents').select('id, number, part, amount, status').eq('source_id', id).eq('kind', 'invoice').eq('status', 'draft').then(ok)]);
  return { active: await Promise.all(active.map(async (r) => ({ ...r, balance: await invoiceBalance(r.id) }))), drafts };
}

export const nextVersion = async (id) => ok(await sb.from('documents').select('id, revision, status').eq('replaces_id', id).maybeSingle());

export async function createDraft(fields, items = []) {
  const doc = ok(await sb.from('documents').insert(pick(fields, DOC_FIELDS)).select('*').single());
  if (items.length) {
    ok(await sb.from('document_items').insert(items.map((it, i) => ({ ...pick(it, ITEM_FIELDS), position: i, document_id: doc.id }))));
  }
  return doc;
}

// Saves a draft and its lines in one step on the server: all of it or none of it.
// Every line carries an id made here, so sending the same save again never adds a line twice.
export const saveDraft = async (id, fields, items, expected = null) => ok(await sb.rpc('save_draft', {
  p_id: id, p_fields: pick(fields, DOC_FIELDS), p_items: items.map((it) => pick(it, ['id', ...ITEM_FIELDS])), p_expected: expected }));
export const reviseQuote = async (id) => ok(await sb.rpc('revise_quote', { p_quote_id: id }));
export const deleteDraft = async (id) => ok(await sb.from('documents').delete().eq('id', id));

export const issuePreview = async (id) => ok(await sb.rpc('issue_preview', { p_id: id }));
export const issueDocument = async (id) => ok(await sb.rpc('issue_document', { p_id: id }));
export const duplicateDocument = async (id) => ok(await sb.rpc('duplicate_document', { p_id: id }));
export const convertQuote = async (id) => ok(await sb.rpc('convert_quote_to_invoice', { p_quote_id: id }));
export const voidReceipt = async (id) => ok(await sb.rpc('void_receipt', { p_id: id }));
export const receiptVoided = async (id) => Boolean(ok(await sb.from('receipt_voids').select('id').eq('id', id).maybeSingle()));
export const createReceipt = async (invoiceId, { amount, method, paymentDate, labelHe, labelEn }) =>
  ok(await sb.rpc('create_receipt_from_invoice', {
    p_invoice_id: invoiceId, p_amount: amount, p_method: method, p_payment_date: paymentDate,
    p_label_he: labelHe || null, p_label_en: labelEn || null,
  }));

// A credit note starts as a draft copy of the invoice's lines; edit it down to what is credited.
export async function createCreditNote(invoice) {
  const items = await getItems(invoice.id);
  return createDraft({ kind: 'credit_note', client_id: invoice.client_id, project_id: invoice.project_id,
    parent_id: invoice.id, currency: invoice.currency, lang: invoice.lang,
    discount_type: invoice.discount_type, discount_value: invoice.discount_value }, items);
}

// ---- Dashboard ----
export async function dashboard() {
  const [recent, open, monthly, yearly, backup, overdue] = await Promise.all([
    listDocuments({ limit: 8 }),
    sb.from('v_client_open_balance').select('*').order('open_balance', { ascending: false }).then(ok),
    sb.from('v_received_monthly').select('*').order('month', { ascending: false }).limit(48).then(ok),
    sb.from('v_received_yearly').select('*').order('year', { ascending: false }).then(ok),
    backupStatus(),
    listDocuments({ overdue: true }),
  ]);
  return { recent, open, monthly, yearly, backup, overdue };
}

// ---- Export ----
export async function issuedForYear(year) {
  return ok(await sb.from('v_documents_recent').select('*').eq('status', 'issued')
    .gte('issue_date', `${year}-01-01`).lte('issue_date', `${year}-12-31`));
}
// Every row of every table. Supabase returns at most 1000 rows per request, so read in pages.
export async function fullBackup() {
  const tables = ['settings', 'clients', 'projects', 'documents', 'document_items', 'services', 'document_messages', 'receipt_voids', 'audit_log'];
  const PAGE = 1000;
  const out = {};
  for (const t of tables) {
    out[t] = [];
    for (let from = 0; ; from += PAGE) {
      const rows = ok(await sb.from(t).select('*').order('id').range(from, from + PAGE - 1));
      out[t].push(...rows);
      if (rows.length < PAGE) break;
    }
  }
  return out;
}
