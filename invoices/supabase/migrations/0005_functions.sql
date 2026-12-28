-- 0005 · Functions: numbering, issuing and the document actions the app calls (RPC).
-- Every public function runs as the table owner (security definer), checks the owner first,
-- pins search_path and names every object with its schema. Safe to paste again.
-- Errors carry a hint the app can switch on: locked, date_order, balance, validation, forbidden.

-- Internal helpers (not reachable from the API)
create or replace function app.today() returns date
language sql stable set search_path = ''
as $$ select (now() at time zone 'Asia/Bangkok')::date $$;

create or replace function app.prefix(p_kind public.document_kind) returns text
language sql immutable set search_path = ''
as $$ select case p_kind when 'invoice' then 'INV' when 'receipt' then 'REC' when 'credit_note' then 'CRN' else 'QUO' end $$;

create or replace function app.require_owner() returns void
language plpgsql stable set search_path = ''
as $$
begin
  if not app.is_owner() then
    raise exception 'Not allowed.' using errcode = '42501', hint = 'forbidden';
  end if;
end $$;

-- "50/50" -> 2, "30/30/40" -> 3, "40% / 60%" -> 2; anything else -> null.
create or replace function app.payment_parts(p_terms text) returns int
language sql immutable set search_path = ''
as $$
  select case when p_terms ~ '^\s*[0-9]+([.][0-9]+)?\s*%?(\s*/\s*[0-9]+([.][0-9]+)?\s*%?)+\s*$'
              then array_length(string_to_array(p_terms, '/'), 1) end
$$;

-- The one place a number is born. One statement: the upsert takes a row lock on (kind, year) that is
-- held until the issuing transaction ends, so concurrent issues queue up and a failed issue rolls the
-- counter back with it. No sequences: they are not transactional and would leave gaps.
create or replace function app.next_number(p_kind public.document_kind, p_year int) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_no int;
begin
  insert into app.counters as c (kind, year, last_no) values (p_kind, p_year, 1)
  on conflict (kind, year) do update set last_no = c.last_no + 1
  returning c.last_no into v_no;
  return format('%s-%s-%s', app.prefix(p_kind), p_year, lpad(v_no::text, 4, '0'));
end $$;

-- Issued totals of an invoice
create or replace function app.invoice_totals(p_invoice_id uuid, out paid numeric, out credited numeric)
language sql stable set search_path = ''
as $$
  select coalesce(sum(amount) filter (where kind = 'receipt'), 0),
         coalesce(sum(amount) filter (where kind = 'credit_note'), 0)
    from public.documents d
   where parent_id = p_invoice_id and status = 'issued'
     and not exists (select 1 from public.receipt_voids v where v.id = d.id)
$$;

-- The invoices a quote really has: issued, and not cancelled by a full credit note.
-- (An earlier build had app.active_invoices with another return type; it may stay, nothing calls it.)
-- A copy of a cancelled invoice, for the same client, stands in its place, whenever it was made.
create or replace function app.quote_invoices(p_quote_id uuid)
returns table (id uuid, number text, part smallint, amount numeric)
language sql stable set search_path = ''
as $$
  with recursive t as (
    select x.id, x.number, x.part, x.amount, x.client_id, x.currency,
           (select c.credited from app.invoice_totals(x.id) c) >= x.amount as cancelled
      from public.documents x
     where x.source_id = p_quote_id and x.kind = 'invoice' and x.status = 'issued'
    union all
    select y.id, y.number, coalesce(y.part, t.part), y.amount, y.client_id, y.currency,
           (select c.credited from app.invoice_totals(y.id) c) >= y.amount
      from t join public.documents y on y.source_id = t.id
     where t.cancelled and y.kind = 'invoice' and y.status = 'issued'
       and y.client_id = t.client_id and y.currency = t.currency
  )
  select t.id, t.number, t.part, t.amount from t where not t.cancelled
$$;

revoke all on all functions in schema app from public, anon, authenticated;
grant execute on function app.is_owner() to authenticated;
grant execute on function app.today() to authenticated;   -- views use it; it only reads the clock
grant execute on function app.quote_invoices(uuid) to authenticated;   -- views use both; rows stay under the caller's RLS
grant execute on function app.invoice_totals(uuid) to authenticated;
grant execute on function app.split_ok(text) to authenticated;   -- a check on documents uses it
grant execute on function app.after_discount(numeric, text, numeric) to authenticated;   -- views use it; plain arithmetic

-- issue_document: validates, numbers, freezes and locks a draft, all in one transaction.
create or replace function public.issue_document(p_id uuid) returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare
  d public.documents;
  inv public.documents;
  src public.documents;
  old public.documents;
  root public.documents;
  v_part int;
  s public.settings;
  c public.clients;
  p public.projects;
  v_date date;
  v_year int;
  v_amount numeric(14,2);
  v_paid numeric;
  v_credited numeric;
  v_last date;
  v_number text;
begin
  perform app.require_owner();

  select * into d from public.documents where id = p_id for update;
  if not found then
    raise exception 'Document not found.' using errcode = 'P0002', hint = 'validation';
  end if;
  if d.status <> 'draft' then
    raise exception 'Document % is already issued.', d.number using errcode = 'P0001', hint = 'locked';
  end if;
  -- Lock the invoice too: two receipts for the same invoice are issued one after the other.
  if d.parent_id is not null then
    select * into inv from public.documents where id = d.parent_id for update;
  end if;

  v_date := coalesce(d.issue_date, app.today());
  v_year := extract(year from v_date)::int;

  select * into s from public.settings where id;
  if not found then
    raise exception 'Settings are missing. Run seed/settings.sql once.' using errcode = 'P0001', hint = 'validation';
  end if;
  select * into c from public.clients where id = d.client_id;
  if d.project_id is not null then
    select * into p from public.projects where id = d.project_id;
  end if;

  -- Amount
  if d.kind = 'receipt' then
    v_amount := d.amount;
    if v_amount is null or v_amount <= 0 then
      raise exception 'A receipt needs an amount above zero.' using errcode = 'P0001', hint = 'validation';
    end if;
    if d.payment_method is null or d.payment_date is null then
      raise exception 'A receipt needs a payment method and the date the payment arrived.' using errcode = 'P0001', hint = 'validation';
    end if;
  else
    select coalesce(sum(line_total), 0) into v_amount from public.document_items where document_id = d.id;
    if v_amount <= 0 then
      raise exception 'Add at least one line with a price before issuing.' using errcode = 'P0001', hint = 'validation';
    end if;
    v_amount := app.after_discount(v_amount, d.discount_type, d.discount_value);
    if v_amount <= 0 then
      raise exception 'The discount leaves nothing to pay.' using errcode = 'P0001', hint = 'discount';
    end if;
  end if;

  -- Receipts and credit notes against their invoice
  if d.kind in ('receipt', 'credit_note') then
    if inv.status <> 'issued' then
      raise exception 'Issue invoice first: a % can only refer to an issued invoice.', replace(d.kind::text, '_', ' ')
        using errcode = 'P0001', hint = 'validation';
    end if;
    if inv.currency <> d.currency then
      raise exception 'Currency % does not match invoice % (%).', d.currency, inv.number, inv.currency
        using errcode = 'P0001', hint = 'validation';
    end if;
    if inv.client_id <> d.client_id then
      raise exception 'The client does not match invoice %.', inv.number using errcode = 'P0001', hint = 'validation';
    end if;
    -- The payment itself may predate the invoice (an advance); the document may not.
    if v_date < inv.issue_date then
      raise exception 'Issue date % is before invoice % (%).', to_char(v_date, 'DD.MM.YYYY'), inv.number, to_char(inv.issue_date, 'DD.MM.YYYY')
        using errcode = 'P0001', hint = 'date_order';
    end if;
    select t.paid, t.credited into v_paid, v_credited from app.invoice_totals(inv.id) t;
    if d.kind = 'receipt' and v_amount > inv.amount - v_credited - v_paid then
      raise exception 'Receipt amount % is more than the open balance % on invoice %.', v_amount, inv.amount - v_credited - v_paid, inv.number
        using errcode = 'P0001', hint = 'balance';
    end if;
    if d.kind = 'credit_note' and v_amount > inv.amount - v_credited then
      raise exception 'Credit amount % is more than what is left to credit on invoice % (%).', v_amount, inv.number, inv.amount - v_credited
        using errcode = 'P0001', hint = 'balance';
    end if;
  end if;

  -- A line without text in the language of the document would reach the client blank.
  if d.kind <> 'receipt' and exists (
    select 1 from public.document_items i where i.document_id = d.id
       and ((d.lang <> 'en' and length(btrim(coalesce(i.description_he, ''))) = 0)
         or (d.lang <> 'he' and length(btrim(coalesce(i.description_en, ''))) = 0))) then
    raise exception 'A line has no text in the language of the document.' using errcode = 'P0001', hint = 'lang_missing';
  end if;

  if d.source_id is not null then
    select * into src from public.documents where id = d.source_id and status = 'issued' for update;
    -- One quote, one invoice; a quote paid in stages, one invoice per stage.
    -- The quote behind this invoice, also through copies of cancelled invoices.
    root := src;
    v_part := d.part;
    while d.kind = 'invoice' and root.kind = 'invoice' loop
      if root.client_id <> d.client_id or root.currency <> d.currency
         or (select t.credited from app.invoice_totals(root.id) t) < root.amount then
        root := null;
      else
        v_part := coalesce(v_part, root.part);
        select * into root from public.documents where id = root.source_id for update;
      end if;
    end loop;
    if d.kind = 'invoice' and root.kind = 'quote' and exists (
      select 1 from public.documents x where x.replaces_id = root.id and x.status = 'issued') then
      raise exception 'Quote % has a newer version.', root.number using errcode = 'P0001', hint = 'quote_replaced';
    end if;
    if d.kind = 'invoice' and src.kind = 'quote' and src.currency <> d.currency then
      raise exception 'Currency % does not match quote % (%).', d.currency, src.number, src.currency using errcode = 'P0001', hint = 'quote_currency';
    end if;
    if d.kind = 'invoice' and root.kind = 'quote' and exists (
      select 1 from app.quote_invoices(root.id) x where coalesce(x.part, 0) = coalesce(v_part, 0)) then
      raise exception 'Quote % already became an invoice.', root.number using errcode = 'P0001', hint = 'quote_accepted';
    end if;
  end if;

  -- A new version takes the place of an issued quote that has not become an invoice.
  if d.replaces_id is not null then
    select * into old from public.documents where id = d.replaces_id for update;
    if exists (select 1 from app.quote_invoices(old.id)) then
      raise exception 'Quote % already became an invoice.', old.number using errcode = 'P0001', hint = 'quote_accepted';
    end if;
  end if;

  -- Number first (this waits for any concurrent issue of the same kind and year), then check the
  -- date order against everything already committed, so numbers and dates always rise together.
  -- A new version keeps the number of the quote it replaces and does not move the counter.
  v_number := case when old.id is null then app.next_number(d.kind, v_year) else old.number end;
  select max(issue_date) into v_last
    from public.documents
   where kind = d.kind and status = 'issued'
     and issue_date >= make_date(v_year, 1, 1) and issue_date < make_date(v_year + 1, 1, 1);
  if old.id is not null then v_last := old.issue_date; end if;
  if v_last is not null and v_date < v_last then
    raise exception 'Issue date % is before the last issued % (%). Use % or later.',
      to_char(v_date, 'DD.MM.YYYY'), app.prefix(d.kind), to_char(v_last, 'DD.MM.YYYY'), to_char(v_last, 'DD.MM.YYYY')
      using errcode = 'P0001', hint = 'date_order';
  end if;

  perform set_config('app.issuing', 'on', true);
  update public.documents set
    status = 'issued',
    number = v_number,
    issued_at = now(),
    issue_date = v_date,
    amount = v_amount,
    due_date = case when kind = 'invoice' then coalesce(due_date, v_date + s.default_due_days) else due_date end,
    valid_until = case when kind = 'quote' then coalesce(valid_until, v_date + s.default_quote_valid_days) else valid_until end,
    snapshot = jsonb_build_object(
      'supplier', jsonb_build_object(
        'name', s.supplier_name, 'name_he', s.supplier_name_he, 'address_he', s.supplier_address_he, 'trading_as', s.trading_as, 'address', s.supplier_address,
        'email', s.supplier_email, 'phone', s.supplier_phone,
        'identifier', case when s.show_identifier and length(btrim(coalesce(s.identifier_value, ''))) > 0
                           then jsonb_build_object('label', s.identifier_label, 'value', s.identifier_value) end),
      'client', jsonb_build_object(
        'display_name', c.display_name, 'legal_name', c.legal_name, 'identifier', c.identifier,
        'contact', c.contact, 'email', c.email, 'address', c.address),
      'project', case when p.id is not null then jsonb_build_object(
        'description', p.description, 'payment_terms', p.payment_terms, 'total', p.total) end,
      'footer_text', s.footer_text,
      'footer_text_he', s.footer_text_he,
      'terms_text', case d.kind when 'invoice' then s.payment_terms_text when 'quote' then s.quote_terms_text end,
      'terms_text_he', case d.kind when 'invoice' then s.payment_terms_text_he when 'quote' then s.quote_terms_text_he end,
      'payment_details_he', case when d.kind = 'invoice' then nullif(btrim(s.payment_details_he), '') end,
      'payment_details_en', case when d.kind = 'invoice' then nullif(btrim(s.payment_details_en), '') end,
      'replaces', case when old.id is not null then jsonb_build_object('number', old.number, 'issue_date', old.issue_date, 'revision', old.revision) end,
      'parent', case when inv.id is not null then jsonb_build_object(
        'number', inv.number, 'issue_date', inv.issue_date, 'amount', inv.amount) end,
      'source', case when src.id is not null then jsonb_build_object('number', src.number, 'kind', src.kind) end,
      -- What a receipt prints as paid so far and still open, frozen at the moment of issue
      'balance', case when d.kind = 'receipt' then jsonb_build_object(
        'invoice_total', inv.amount, 'credited', v_credited, 'paid_before', v_paid,
        'paid_now', v_amount, 'open_after', inv.amount - v_credited - v_paid - v_amount) end)
  where id = d.id
  returning * into d;
  perform set_config('app.issuing', 'off', true);

  return d;
end $$;

-- issue_preview: what issuing would do right now, without doing it. Read only.
create or replace function public.issue_preview(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  d public.documents;
  inv public.documents;
  old public.documents;
  v_date date;
  v_year int;
  v_last date;
  v_next int;
  v_amount numeric;
  v_paid numeric;
  v_credited numeric;
begin
  perform app.require_owner();
  select * into d from public.documents where id = p_id;
  if not found then
    raise exception 'Document not found.' using errcode = 'P0002', hint = 'validation';
  end if;
  if d.status <> 'draft' then
    return jsonb_build_object('issued', true, 'number', d.number);
  end if;
  v_date := coalesce(d.issue_date, app.today());
  v_year := extract(year from v_date)::int;
  select coalesce(max(last_no), 0) + 1 into v_next from app.counters where kind = d.kind and year = v_year;
  select max(issue_date) into v_last from public.documents
   where kind = d.kind and status = 'issued'
     and issue_date >= make_date(v_year, 1, 1) and issue_date < make_date(v_year + 1, 1, 1);
  if d.replaces_id is not null then
    select * into old from public.documents where id = d.replaces_id;
    if exists (select 1 from app.quote_invoices(old.id)) then
      raise exception 'Quote % already became an invoice.', old.number using errcode = 'P0001', hint = 'quote_accepted';
    end if;
    v_last := old.issue_date;
  end if;
  if d.parent_id is not null then
    select * into inv from public.documents where id = d.parent_id;
    select t.paid, t.credited into v_paid, v_credited from app.invoice_totals(inv.id) t;
  end if;
  if d.kind = 'receipt' then
    v_amount := d.amount;
  else
    select app.after_discount(coalesce(sum(line_total), 0), d.discount_type, d.discount_value) into v_amount
      from public.document_items where document_id = d.id;
  end if;
  return jsonb_build_object(
    'issued', false,
    'issue_date', v_date,
    'next_number', coalesce(old.number, format('%s-%s-%s', app.prefix(d.kind), v_year, lpad(v_next::text, 4, '0'))),
    'revision', d.revision,
    'old_amount', old.amount,
    'min_issue_date', nullif(greatest(coalesce(v_last, '-infinity'::date), coalesce(inv.issue_date, '-infinity'::date)), '-infinity'::date),
    'amount', v_amount,
    'open_balance', case when inv.id is not null then inv.amount - v_credited - v_paid end);
end $$;

-- duplicate_document: a new draft from any document, lines included.
create or replace function public.duplicate_document(p_id uuid) returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare
  d public.documents;
  n public.documents;
  v_quote uuid;
begin
  perform app.require_owner();
  select * into d from public.documents where id = p_id;
  if not found then
    raise exception 'Document not found.' using errcode = 'P0002', hint = 'validation';
  end if;
  -- A copy of a cancelled invoice takes its place, so the quote knows that this part is billed.
  if d.kind = 'invoice' and d.status = 'issued' and (select t.credited from app.invoice_totals(d.id) t) >= d.amount then
    select q.id into v_quote from public.documents q where q.id = d.source_id and q.kind = 'quote';
  end if;
  insert into public.documents (kind, client_id, project_id, parent_id, source_id, currency, amount,
                                payment_method, label_he, label_en, notes_he, notes_en, lang, discount_type, discount_value, payment_split, part)
  values (d.kind, d.client_id, d.project_id, d.parent_id, coalesce(v_quote, d.id), d.currency,
          case when d.kind = 'receipt' then d.amount end,
          d.payment_method, d.label_he, d.label_en, d.notes_he, d.notes_en, d.lang, d.discount_type, d.discount_value, d.payment_split,
          case when v_quote is not null then d.part end)
  returning * into n;
  insert into public.document_items (document_id, position, description_he, description_en, qty, unit_price)
  select n.id, i.position, i.description_he, i.description_en, i.qty, i.unit_price
    from public.document_items i where i.document_id = d.id order by i.position;
  return n;
end $$;

-- void_receipt: a receipt that was issued by mistake stops counting. Nothing in it changes and its number stays taken.
create or replace function public.void_receipt(p_id uuid) returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare
  d public.documents;
begin
  perform app.require_owner();
  select * into d from public.documents where id = p_id;
  if not found or d.kind <> 'receipt' or d.status <> 'issued' then
    raise exception 'Only an issued receipt can be voided.' using errcode = 'P0001', hint = 'validation';
  end if;
  perform 1 from public.documents where id = d.parent_id for update;   -- one at a time with receipts and credits on the same invoice
  insert into public.receipt_voids (id) values (d.id) on conflict do nothing;
  return d;
end $$;

-- create_receipt_from_invoice: a draft receipt in one click. Labels default to the payment terms,
-- e.g. "מקדמה 1 מתוך 2" / "Advance payment 1 of 2" for a 50/50 project.
create or replace function public.create_receipt_from_invoice(
  p_invoice_id uuid,
  p_amount numeric,
  p_method public.payment_method,
  p_payment_date date,
  p_label_he text default null,
  p_label_en text default null
) returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare
  inv public.documents;
  n public.documents;
  v_terms text;
  v_parts int;
  v_seq int;
  v_paid numeric;
  v_credited numeric;
  v_balance numeric;
  v_he text := nullif(btrim(p_label_he), '');
  v_en text := nullif(btrim(p_label_en), '');
begin
  perform app.require_owner();
  select * into inv from public.documents where id = p_invoice_id;
  if not found or inv.kind <> 'invoice' then
    raise exception 'Invoice not found.' using errcode = 'P0002', hint = 'validation';
  end if;
  if inv.status <> 'issued' then
    raise exception 'Issue invoice first: a receipt can only refer to an issued invoice.' using errcode = 'P0001', hint = 'validation';
  end if;
  select t.paid, t.credited into v_paid, v_credited from app.invoice_totals(inv.id) t;
  v_balance := inv.amount - v_credited - v_paid;
  if p_amount is null or p_amount <= 0 then
    raise exception 'A receipt needs an amount above zero.' using errcode = 'P0001', hint = 'validation';
  end if;
  if p_amount > v_balance then
    raise exception 'Receipt amount % is more than the open balance % on invoice %.', p_amount, v_balance, inv.number
      using errcode = 'P0001', hint = 'balance';
  end if;

  if v_he is null and v_en is null then
    if inv.part is not null then
      select app.payment_parts(q.payment_split) into v_parts from public.documents q where q.id = inv.source_id;
    else
      select pr.payment_terms into v_terms from public.projects pr where pr.id = inv.project_id;
      v_parts := app.payment_parts(v_terms);
    end if;
    select count(*) + 1 into v_seq from public.documents x where x.parent_id = inv.id and x.kind = 'receipt'
      and not exists (select 1 from public.receipt_voids v where v.id = x.id);
    if inv.part is not null and p_amount = v_balance and v_paid = 0 then
      -- The invoice itself is one stage of a quote, and this pays all of it.
      v_he := case when inv.part = 1 then 'מקדמה' when inv.part = v_parts then 'יתרה' else format('תשלום %s מתוך %s', inv.part, v_parts) end;
      v_en := case when inv.part = 1 then 'Advance payment' when inv.part = v_parts then 'Balance' else format('Payment %s of %s', inv.part, v_parts) end;
    elsif inv.part is not null then
      v_he := 'תשלום חלקי';
      v_en := 'Partial payment';
    elsif v_parts >= 2 and v_seq < v_parts then
      v_he := format('מקדמה %s מתוך %s', v_seq, v_parts);
      v_en := format('Advance payment %s of %s', v_seq, v_parts);
    elsif v_parts >= 2 then
      v_he := format('תשלום %s מתוך %s', v_seq, v_parts);
      v_en := format('Payment %s of %s', v_seq, v_parts);
    elsif p_amount = v_balance and v_paid = 0 then
      v_he := 'תשלום מלא';
      v_en := 'Full payment';
    elsif p_amount = v_balance then
      v_he := 'תשלום יתרה';
      v_en := 'Balance payment';
    else
      v_he := 'תשלום חלקי';
      v_en := 'Partial payment';
    end if;
  end if;

  insert into public.documents (kind, client_id, project_id, parent_id, currency, amount,
                                payment_method, payment_date, label_he, label_en, lang)
  values ('receipt', inv.client_id, inv.project_id, inv.id, inv.currency, p_amount,
          p_method, p_payment_date, v_he, v_en, inv.lang)
  returning * into n;
  return n;
end $$;

-- convert_quote_to_invoice: an issued quote becomes a draft invoice with the same lines.
-- A quote paid in stages gives one invoice per stage, in order; the last one takes what is left.
create or replace function public.convert_quote_to_invoice(p_quote_id uuid) returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare
  q public.documents;
  n public.documents;
  v_split int[];
  v_part int;
  v_done int;
  v_billed numeric;
  v_amount numeric;
  v_he text;
  v_en text;
begin
  perform app.require_owner();
  select * into q from public.documents where id = p_quote_id for update;
  if not found or q.kind <> 'quote' then
    raise exception 'Quote not found.' using errcode = 'P0002', hint = 'validation';
  end if;
  if q.status <> 'issued' then
    raise exception 'Issue the quote before turning it into an invoice.' using errcode = 'P0001', hint = 'validation';
  end if;
  if exists (select 1 from public.documents x where x.replaces_id = q.id and x.status = 'issued') then
    raise exception 'Quote % has a newer version.', q.number using errcode = 'P0001', hint = 'quote_replaced';
  end if;
  v_split := string_to_array(q.payment_split, '/')::int[];
  -- The first stage that has no invoice.
  select min(p) into v_part from generate_series(1, coalesce(array_length(v_split, 1), 1)) p
   where not exists (select 1 from app.quote_invoices(q.id) x where coalesce(x.part, 1) = p);
  select count(*), coalesce(sum(x.amount), 0) into v_done, v_billed from app.quote_invoices(q.id) x;
  if v_part is null or (v_split is null and v_done > 0) then
    raise exception 'Quote % already became an invoice.', q.number using errcode = 'P0001', hint = 'quote_accepted';
  end if;
  select * into n from public.documents where source_id = q.id and kind = 'invoice' and status = 'draft' order by created_at limit 1;
  if found then return n; end if;   -- pressed before: back to the same draft

  if v_split is not null then
    -- The last invoice that is missing takes what is left; no stage ever bills more than that.
    v_amount := case when v_done = array_length(v_split, 1) - 1 then q.amount - v_billed
                     else least(round(q.amount * v_split[v_part] / 100, 2), q.amount - v_billed) end;
    if v_amount <= 0 then
      raise exception 'Quote % is already billed in full.', q.number using errcode = 'P0001', hint = 'quote_accepted';
    end if;
    select string_agg(nullif(btrim(i.description_he), ''), ' + ' order by i.position), string_agg(nullif(btrim(i.description_en), ''), ' + ' order by i.position)
      into v_he, v_en from public.document_items i where i.document_id = q.id;
    insert into public.documents (kind, client_id, project_id, source_id, currency, notes_he, notes_en, lang, part)
    values ('invoice', q.client_id, q.project_id, q.id, q.currency, q.notes_he, q.notes_en, q.lang, v_part)
    returning * into n;
    insert into public.document_items (document_id, position, description_he, description_en, qty, unit_price)
    values (n.id, 0,
      case when q.lang <> 'en' then format('%s, %s%% מהצעת מחיר %s: %s',
        case when v_part = 1 then 'מקדמה' when v_part = array_length(v_split, 1) then 'יתרה' else format('תשלום %s מתוך %s', v_part, array_length(v_split, 1)) end,
        v_split[v_part], q.number, v_he) end,
      case when q.lang <> 'he' then format('%s, %s%% of quote %s: %s',
        case when v_part = 1 then 'Advance payment' when v_part = array_length(v_split, 1) then 'Balance' else format('Payment %s of %s', v_part, array_length(v_split, 1)) end,
        v_split[v_part], q.number, v_en) end,
      1, v_amount);
    return n;
  end if;
  insert into public.documents (kind, client_id, project_id, source_id, currency, notes_he, notes_en, lang, discount_type, discount_value)
  values ('invoice', q.client_id, q.project_id, q.id, q.currency, q.notes_he, q.notes_en, q.lang, q.discount_type, q.discount_value)
  returning * into n;
  insert into public.document_items (document_id, position, description_he, description_en, qty, unit_price)
  select n.id, i.position, i.description_he, i.description_en, i.qty, i.unit_price
    from public.document_items i where i.document_id = q.id order by i.position;
  return n;
end $$;

-- save_draft: the whole draft in one transaction. Line ids come from the app, so a retry after a lost
-- connection writes the same lines again instead of adding them twice. p_expected refuses a stale tab.
create or replace function public.save_draft(p_id uuid, p_fields jsonb, p_items jsonb, p_expected timestamptz default null)
returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare
  d public.documents;
  f public.documents;
begin
  perform app.require_owner();
  select * into d from public.documents where id = p_id for update;
  if not found then
    raise exception 'Document not found.' using errcode = 'P0002', hint = 'validation';
  end if;
  if d.status <> 'draft' then
    raise exception 'Document % is issued and cannot be changed.', d.number using errcode = 'P0001', hint = 'locked';
  end if;
  if p_expected is not null and d.updated_at <> p_expected then
    raise exception 'The draft was changed somewhere else.' using errcode = 'P0001', hint = 'stale';
  end if;
  f := jsonb_populate_record(d, p_fields);
  update public.documents set
    client_id = f.client_id, project_id = f.project_id, currency = f.currency, lang = f.lang, amount = f.amount,
    issue_date = f.issue_date, due_date = f.due_date, valid_until = f.valid_until,
    payment_method = f.payment_method, payment_date = f.payment_date,
    label_he = f.label_he, label_en = f.label_en, notes_he = f.notes_he, notes_en = f.notes_en,
    discount_type = f.discount_type, discount_value = f.discount_value, payment_split = f.payment_split
  where id = p_id returning * into d;
  if d.kind <> 'receipt' then
    delete from public.document_items i where i.document_id = p_id
       and i.id not in (select (x ->> 'id')::uuid from jsonb_array_elements(p_items) x);
    insert into public.document_items as i (id, document_id, position, description_he, description_en, qty, unit_price)
    select (x ->> 'id')::uuid, p_id, (o - 1)::int, x ->> 'description_he', x ->> 'description_en',
           (x ->> 'qty')::numeric, (x ->> 'unit_price')::numeric
      from jsonb_array_elements(p_items) with ordinality t(x, o)
    on conflict (id) do update set position = excluded.position, description_he = excluded.description_he,
      description_en = excluded.description_en, qty = excluded.qty, unit_price = excluded.unit_price
      where i.document_id = p_id and (i.position, i.description_he, i.description_en, i.qty, i.unit_price)
        is distinct from (excluded.position, excluded.description_he, excluded.description_en, excluded.qty, excluded.unit_price);
  end if;
  return d;
end $$;

-- revise_quote: "edit" on a quote that was already sent. The sent one stays exactly as the client got it;
-- a draft of the next version opens with the same lines. Pressing again returns to the same draft.
create or replace function public.revise_quote(p_quote_id uuid) returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare
  q public.documents;
  n public.documents;
begin
  perform app.require_owner();
  select * into q from public.documents where id = p_quote_id for update;
  if not found or q.kind <> 'quote' or q.status <> 'issued' then
    raise exception 'Only an issued quote can get a new version.' using errcode = 'P0001', hint = 'validation';
  end if;
  if exists (select 1 from app.quote_invoices(q.id)) then
    raise exception 'Quote % already became an invoice.', q.number using errcode = 'P0001', hint = 'quote_accepted';
  end if;
  select * into n from public.documents where replaces_id = q.id;
  if found then return n; end if;
  insert into public.documents (kind, client_id, project_id, currency, notes_he, notes_en, lang, replaces_id, revision, discount_type, discount_value, payment_split)
  values ('quote', q.client_id, q.project_id, q.currency, q.notes_he, q.notes_en, q.lang, q.id, q.revision + 1, q.discount_type, q.discount_value, q.payment_split)
  returning * into n;
  insert into public.document_items (document_id, position, description_he, description_en, qty, unit_price)
  select n.id, i.position, i.description_he, i.description_en, i.qty, i.unit_price
    from public.document_items i where i.document_id = q.id order by i.position;
  return n;
end $$;

-- mark_backup: called by the app right after a full JSON export. Server time, not device time.
create or replace function public.mark_backup() returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  perform app.require_owner();
  update public.settings set last_backup_at = now() where id returning last_backup_at into v_at;
  return v_at;
end $$;

revoke all on function public.issue_document(uuid) from public, anon, authenticated;
revoke all on function public.issue_preview(uuid) from public, anon, authenticated;
revoke all on function public.duplicate_document(uuid) from public, anon, authenticated;
revoke all on function public.void_receipt(uuid) from public, anon, authenticated;
revoke all on function public.create_receipt_from_invoice(uuid, numeric, public.payment_method, date, text, text) from public, anon, authenticated;
revoke all on function public.convert_quote_to_invoice(uuid) from public, anon, authenticated;
revoke all on function public.save_draft(uuid, jsonb, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.revise_quote(uuid) from public, anon, authenticated;
revoke all on function public.mark_backup() from public, anon, authenticated;
grant execute on function public.issue_document(uuid) to authenticated;
grant execute on function public.issue_preview(uuid) to authenticated;
grant execute on function public.duplicate_document(uuid) to authenticated;
grant execute on function public.void_receipt(uuid) to authenticated;
grant execute on function public.create_receipt_from_invoice(uuid, numeric, public.payment_method, date, text, text) to authenticated;
grant execute on function public.convert_quote_to_invoice(uuid) to authenticated;
grant execute on function public.save_draft(uuid, jsonb, jsonb, timestamptz) to authenticated;
grant execute on function public.revise_quote(uuid) to authenticated;
grant execute on function public.mark_backup() to authenticated;

insert into app.migrations (name) values ('0005_functions') on conflict do nothing;
