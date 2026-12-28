-- 0006 · Views: invoice status and balance, quote status, dashboard, backup banner.
-- security_invoker = true on every view, so the caller's RLS applies (a plain view would read as its owner).
-- Status is always derived from issued documents; no stored status field can drift. Safe to paste again.

create or replace view public.v_invoice_balances with (security_invoker = true) as
select i.id,
       i.number,
       i.client_id,
       i.project_id,
       i.currency,
       i.issue_date,
       i.due_date,
       i.amount,
       t.paid,
       t.credited,
       i.amount - t.credited - t.paid as balance,
       case when t.credited >= i.amount then 'cancelled'
            when t.paid >= i.amount - t.credited then 'paid'
            when t.paid > 0 then 'partially_paid'
            else 'open' end as invoice_status,
       (t.credited < i.amount and t.paid < i.amount - t.credited
        and i.due_date is not null and i.due_date < app.today()) as is_overdue
  from public.documents i
  cross join lateral (
    select coalesce(sum(x.amount) filter (where x.kind = 'receipt'), 0)::numeric(14,2) as paid,
           coalesce(sum(x.amount) filter (where x.kind = 'credit_note'), 0)::numeric(14,2) as credited
      from public.documents x
     where x.parent_id = i.id and x.status = 'issued'
       and not exists (select 1 from public.receipt_voids v where v.id = x.id)) t
 where i.kind = 'invoice' and i.status = 'issued';

-- A fully credited (cancelled) invoice does not count: its quote can be billed again.
create or replace view public.v_quote_status with (security_invoker = true) as
select q.id,
       q.number,
       q.client_id,
       q.currency,
       q.issue_date,
       q.valid_until,
       q.amount,
       (select min(inv.number) from app.quote_invoices(q.id) inv) as invoice_number,
       case when exists (select 1 from app.quote_invoices(q.id) inv) then 'accepted'
            when nv.number is not null then 'replaced'
            when q.valid_until is not null and q.valid_until < app.today() then 'expired'
            else 'open' end as quote_status,
       nv.id as replaced_by_id,
       nv.number as replaced_by_number,
       q.payment_split,
       (select count(*) from app.quote_invoices(q.id) inv)::int as invoices_issued,
       (select coalesce(sum(inv.amount), 0) from app.quote_invoices(q.id) inv)::numeric(14,2) as billed
  from public.documents q
  left join public.documents nv on nv.replaces_id = q.id and nv.status = 'issued'
 where q.kind = 'quote' and q.status = 'issued';

-- Which invoices a quote has, stage by stage.
create or replace view public.v_quote_invoices with (security_invoker = true) as
select q.id as quote_id, inv.id, inv.number, inv.part, inv.amount
  from public.documents q cross join lateral app.quote_invoices(q.id) inv
 where q.kind = 'quote' and q.status = 'issued';

-- Every document with what a list needs: client name, a display amount for drafts, derived status.
create or replace view public.v_documents_recent with (security_invoker = true) as
select d.id,
       d.kind,
       d.status,
       d.number,
       d.client_id,
       c.display_name as client_name,
       d.project_id,
       d.parent_id,
       par.number as parent_number,
       d.currency,
       coalesce(d.amount, greatest(app.after_discount((select sum(it.line_total) from public.document_items it where it.document_id = d.id), d.discount_type, d.discount_value), 0), 0)::numeric(14,2) as display_amount,
       d.issue_date,
       d.due_date,
       d.valid_until,
       d.payment_date,
       d.label_he,
       d.label_en,
       d.issued_at,
       d.created_at,
       d.updated_at,
       case when d.status = 'draft' then 'draft'
            when d.kind = 'invoice' then b.invoice_status
            when d.kind = 'quote' then qs.quote_status
            when d.kind = 'receipt' and exists (select 1 from public.receipt_voids v where v.id = d.id) then 'cancelled'
            else 'issued' end as display_status,
       b.balance,
       d.lang,
       d.revision,
       rep.number as replaces_number,
       coalesce(b.is_overdue, false) as is_overdue,
       d.payment_split,
       qs.invoices_issued
  from public.documents d
  join public.clients c on c.id = d.client_id
  left join public.documents par on par.id = d.parent_id
  left join public.v_invoice_balances b on b.id = d.id
  left join public.v_quote_status qs on qs.id = d.id
  left join public.documents rep on rep.id = d.replaces_id
 order by coalesce(d.issued_at, d.updated_at) desc;

create or replace view public.v_client_open_balance with (security_invoker = true) as
select b.client_id,
       c.display_name as client_name,
       b.currency,
       sum(b.balance)::numeric(14,2) as open_balance,
       count(*) as open_invoices,
       count(*) filter (where b.is_overdue) as overdue_invoices
  from public.v_invoice_balances b
  join public.clients c on c.id = b.client_id
 where b.invoice_status in ('open', 'partially_paid')
 group by b.client_id, c.display_name, b.currency;

-- Money received, by the date it arrived (payment_date), per currency, no conversion.
create or replace view public.v_received_monthly with (security_invoker = true) as
select date_trunc('month', r.payment_date)::date as month,
       r.currency,
       sum(r.amount)::numeric(14,2) as received,
       count(*) as receipts
  from public.documents r
 where r.kind = 'receipt' and r.status = 'issued'
   and not exists (select 1 from public.receipt_voids v where v.id = r.id)
 group by 1, 2;

create or replace view public.v_received_yearly with (security_invoker = true) as
select extract(year from r.payment_date)::int as year,
       r.currency,
       sum(r.amount)::numeric(14,2) as received,
       count(*) as receipts
  from public.documents r
 where r.kind = 'receipt' and r.status = 'issued'
   and not exists (select 1 from public.receipt_voids v where v.id = r.id)
 group by 1, 2;

-- Backup banner: show it when 30 days passed or anything was issued since the last full export.
create or replace view public.v_backup_status with (security_invoker = true) as
select s.last_backup_at,
       case when s.last_backup_at is not null then app.today() - (s.last_backup_at at time zone 'Asia/Bangkok')::date end as days_since,
       (select count(*) from public.documents d
         where d.status = 'issued'
           and (s.last_backup_at is null or d.issued_at > s.last_backup_at)) as issued_since_backup,
       ((select count(*) from public.documents d
          where d.status = 'issued'
            and (s.last_backup_at is null or d.issued_at > s.last_backup_at)) > 0
        or (s.last_backup_at is not null and now() - s.last_backup_at > interval '30 days')) as needs_backup
  from public.settings s
 where s.id;

grant select on public.v_invoice_balances, public.v_quote_status, public.v_quote_invoices, public.v_documents_recent,
  public.v_client_open_balance, public.v_received_monthly, public.v_received_yearly,
  public.v_backup_status to authenticated;
revoke all on public.v_invoice_balances, public.v_quote_status, public.v_quote_invoices, public.v_documents_recent,
  public.v_client_open_balance, public.v_received_monthly, public.v_received_yearly,
  public.v_backup_status from anon;

-- Views call app.today(); the signed-in role may run it (it only reads the clock).
grant execute on function app.today() to authenticated;

insert into app.migrations (name) values ('0006_views') on conflict do nothing;
