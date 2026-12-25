-- InvoiceKit workspace: settings, customers, products, documents and payments per user.
-- Safe to run on a project that already has invoice_batches / profiles; it does not touch them.
--
-- Documents and payments are read through RLS but written only by the functions below, which
-- keep numbering gap-free, issued documents immutable, and credits/payments within limits.
-- The one way around that is deliberate: owners can erase their own workspace and restore a
-- backup into it. A restored backup must be consistent, but it is the owner's word.
-- Business fields live in `data`; the columns used for rules are generated from it.

create table public.workspaces (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  settings   jsonb not null check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) < 2000000),
  counters   jsonb not null default '{}' check (jsonb_typeof(counters) = 'object' and pg_column_size(counters) < 100000),
  updated_at timestamptz not null default now()
);

create table public.customers (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id      uuid not null,
  data    jsonb not null check (data->>'id' = id::text and pg_column_size(data) < 20000),
  primary key (user_id, id)
);

create table public.products (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id      uuid not null,
  data    jsonb not null check (data->>'id' = id::text and pg_column_size(data) < 20000),
  primary key (user_id, id)
);

create table public.documents (
  user_id    uuid not null references auth.users(id) on delete cascade,
  id         uuid not null,
  data       jsonb not null check (data->>'id' = id::text and pg_column_size(data) < 500000),
  type       text generated always as (data->>'type') stored not null check (type in ('invoice', 'credit_note', 'quote')),
  status     text generated always as (data->>'status') stored not null
             check (status in ('draft', 'issued', 'accepted', 'declined', 'cancelled')),
  number     text generated always as (data->>'number') stored,
  source_key text generated always as (data->>'sourceKey') stored,
  ref_id     text generated always as (data->>'refId') stored,
  total      bigint generated always as ((data->'totals'->>'total')::bigint) stored not null,
  primary key (user_id, id),
  check ((status = 'draft') = (number is null)),
  check (status = 'draft' or total > 0),
  check (number ~ '^[A-Za-z0-9/-]{1,16}$'),
  check (type = 'quote' or status not in ('accepted', 'declined')),
  -- ref_id is compared as text, so only the usual spelling of a uuid is allowed.
  check (ref_id = (ref_id::uuid)::text)
);
create unique index documents_number on public.documents (user_id, type, number);
create unique index documents_live_source on public.documents (user_id, source_key)
  where source_key is not null and status <> 'cancelled';
create index documents_ref on public.documents (user_id, ref_id) where ref_id is not null;

create table public.payments (
  user_id     uuid not null,
  id          uuid not null,
  document_id uuid not null,
  data        jsonb not null check (data->>'id' = id::text and data->>'documentId' = document_id::text and pg_column_size(data) < 10000
              and jsonb_typeof(data->'amount') = 'number'
              and coalesce(data->>'date', '') ~ '^\d{4}-\d{2}-\d{2}$'),
  amount      bigint generated always as ((data->>'amount')::bigint) stored not null check (amount > 0),
  kind        text generated always as (data->>'kind') stored not null check (kind in ('payment', 'refund')),
  primary key (user_id, id),
  foreign key (user_id, document_id) references public.documents (user_id, id) on delete cascade
);
create index payments_document on public.payments (user_id, document_id);

-- Row level security ---------------------------------------------------------

alter table public.workspaces enable row level security;
alter table public.customers  enable row level security;
alter table public.products   enable row level security;
alter table public.documents  enable row level security;
alter table public.payments   enable row level security;

create policy own_rows on public.workspaces for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy own_rows on public.customers for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy own_rows on public.products for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy own_rows on public.documents for select to authenticated using ((select auth.uid()) = user_id);
create policy own_rows on public.payments  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.workspaces, public.customers, public.products, public.documents, public.payments from anon, authenticated;
grant select on public.workspaces, public.documents, public.payments to authenticated;
grant select, insert, update, delete on public.customers, public.products to authenticated;

-- Helpers --------------------------------------------------------------------

/* Locks the caller's workspace so that their writes run one at a time. */
create function public.ik_lock() returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.' using errcode = 'P0001'; end if;
  perform 1 from public.workspaces where user_id = uid for update;
  if not found then raise exception 'Save your business details in Settings first.'; end if;
  return uid;
end $$;

create function public.ik_resolve_prefix(prefix text, d date) returns text
language sql immutable set search_path = '' as $$
  select replace(prefix, '{FY}',
    to_char(d - interval '3 months', 'YY') || '-' || to_char(d + interval '9 months', 'YY'));
$$;

/* Payments less refunds. */
create function public.ik_paid(uid uuid, doc uuid) returns bigint
language sql stable set search_path = '' as $$
  select coalesce(sum(case kind when 'refund' then -amount else amount end), 0)::bigint
  from public.payments where user_id = uid and document_id = doc;
$$;

create function public.ik_credited(uid uuid, doc uuid) returns bigint
language sql stable set search_path = '' as $$
  select coalesce(sum(total), 0)::bigint from public.documents
  where user_id = uid and ref_id = doc::text and type = 'credit_note' and status = 'issued';
$$;

/* Whether credit notes exceed an invoice, in total or on any item. */
create function public.ik_over_credited(uid uuid, inv uuid) returns boolean
language sql stable set search_path = '' as $$
  select public.ik_credited(uid, inv) > (select total from public.documents where user_id = uid and id = inv)
    or exists (
      select 1 from (
        select l->>'sourceLineId' as line, sum((l->>'quantity')::numeric) as quantity
          from public.documents d, jsonb_array_elements(d.data->'lines') l
          where d.user_id = uid and d.ref_id = inv::text and d.type = 'credit_note' and d.status = 'issued'
          group by 1
      ) credited
      left join (
        select l->>'id' as line, (l->>'quantity')::numeric as quantity
          from public.documents d, jsonb_array_elements(d.data->'lines') l
          where d.user_id = uid and d.id = inv
      ) sold using (line)
      where credited.quantity > coalesce(sold.quantity, 0)
    );
$$;

/* Refuses documents the app could not show, or whose amounts do not add up. */
create function public.ik_check_doc(doc jsonb) returns void
language plpgsql stable set search_path = '' as $$
declare t jsonb := doc->'totals'; ok boolean;
begin
  ok := jsonb_typeof(doc) = 'object' and jsonb_typeof(doc->'seller') = 'object' and jsonb_typeof(doc->'buyer') = 'object'
    and jsonb_typeof(doc->'lines') = 'array' and jsonb_typeof(t) = 'object' and doc->>'date' is not null;
  if ok and doc->>'status' is distinct from 'draft' then
    ok := doc->>'date' ~ '^\d{4}-\d{2}-\d{2}$'
      and jsonb_typeof(doc->'seller'->'name') = 'string' and doc->'seller'->>'name' ~ '\S'
      and jsonb_typeof(doc->'buyer'->'name') = 'string' and doc->'buyer'->>'name' ~ '\S'
      and jsonb_array_length(doc->'lines') > 0
      and not exists (
        select 1 from unnest(array['taxable', 'cgst', 'sgst', 'igst', 'tax', 'roundOff', 'total']) f
        where jsonb_typeof(t->f) is distinct from 'number' or t->>f !~ '^-?\d{1,15}$')
      and not exists (
        select 1 from jsonb_array_elements(doc->'lines') l, unnest(array['taxable', 'cgst', 'sgst', 'igst', 'total']) f
        where jsonb_typeof(l->f) is distinct from 'number' or l->>f !~ '^\d{1,15}$')
      and not exists (
        select 1 from jsonb_array_elements(doc->'lines') l
        where jsonb_typeof(l->'quantity') is distinct from 'number' or (l->>'quantity')::numeric <= 0);
    -- Separate, so that amounts are only read as numbers once they are known to be numbers.
    if ok then
      select (t->>'taxable')::bigint = sum((l->>'taxable')::bigint) and (t->>'cgst')::bigint = sum((l->>'cgst')::bigint)
         and (t->>'sgst')::bigint = sum((l->>'sgst')::bigint) and (t->>'igst')::bigint = sum((l->>'igst')::bigint)
         and (t->>'tax')::bigint = (t->>'cgst')::bigint + (t->>'sgst')::bigint + (t->>'igst')::bigint
         and (t->>'total')::bigint = (t->>'taxable')::bigint + (t->>'tax')::bigint + (t->>'roundOff')::bigint
         and abs((t->>'roundOff')::bigint) <= 100 and (doc->>'date')::date is not null
         and bool_and((l->>'total')::bigint = (l->>'taxable')::bigint + (l->>'cgst')::bigint + (l->>'sgst')::bigint + (l->>'igst')::bigint)
        into ok from jsonb_array_elements(doc->'lines') l;
    end if;
  end if;
  if ok is not true then raise exception 'Document % is incomplete or its amounts do not add up.', coalesce(doc->>'number', ''); end if;
end $$;

-- API ------------------------------------------------------------------------

create function public.save_settings(p_settings jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  insert into public.workspaces (user_id, settings) values (auth.uid(), p_settings)
  on conflict (user_id) do update set settings = excluded.settings, updated_at = now();
end $$;

create function public.save_draft(p_doc jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.ik_lock(); old text;
begin
  p_doc := p_doc || '{"status":"draft","number":null}';
  perform public.ik_check_doc(p_doc);
  select number into old from public.documents
    where user_id = uid and id = (p_doc->>'id')::uuid and status <> 'draft';
  if found then raise exception '% has already been issued and cannot be edited.', old; end if;
  insert into public.documents (user_id, id, data)
  values (uid, (p_doc->>'id')::uuid, p_doc)
  on conflict (user_id, id) do update set data = excluded.data;
end $$;

create function public.delete_draft(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.ik_lock();
begin
  if exists (select 1 from public.documents where user_id = uid and id = p_id and status <> 'draft') then
    raise exception 'Issued documents cannot be deleted. Cancel it instead.';
  end if;
  delete from public.documents where user_id = uid and id = p_id;
end $$;

/* p_items: [{doc, payment?}]. Allocates numbers and stores everything, or nothing. */
create function public.issue_documents(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.ik_lock();
  ws public.workspaces;
  item jsonb; doc jsonb; pay jsonb; inv public.documents;
  prefix text; series text; n int; num text; live text;
  issued jsonb := '[]';
begin
  if jsonb_array_length(p_items) > 500 then raise exception 'Too many documents in one request.'; end if;
  select * into ws from public.workspaces where user_id = uid;
  for item in select value from jsonb_array_elements(p_items) with ordinality order by ordinality loop
    doc := (item->'doc') || '{"status":"issued","number":null}';
    perform public.ik_check_doc(doc);
    pay := nullif(item->'payment', 'null');

    select number into live from public.documents
      where user_id = uid and id = (doc->>'id')::uuid and status <> 'draft';
    if found then raise exception 'Already issued as %.', live; end if;

    if doc->>'sourceKey' is not null then
      select coalesce(number, '(draft)') into live from public.documents
        where user_id = uid and source_key = doc->>'sourceKey' and status <> 'cancelled' and id <> (doc->>'id')::uuid;
      if found then raise exception 'Order % already has invoice %.', doc->>'orderRef', live; end if;
    end if;

    if doc->>'type' = 'credit_note' then
      select * into inv from public.documents
        where user_id = uid and id = (doc->>'refId')::uuid and type = 'invoice' and status = 'issued';
      if not found then raise exception 'The invoice is no longer open for credit.'; end if;
    end if;

    prefix := public.ik_resolve_prefix(ws.settings->'prefixes'->>(doc->>'type'), (doc->>'date')::date);
    series := (doc->>'type') || ':' || prefix;
    n := coalesce((ws.counters->>series)::int, 1);
    num := prefix || case when n < 1000 then lpad(n::text, 3, '0') else n::text end;
    if num is null or num !~ '^[A-Za-z0-9/-]{1,16}$' then
      raise exception '"%" is not a valid GST number. Use up to 16 letters, digits, "-" and "/".', num;
    end if;
    if exists (select 1 from public.documents where user_id = uid and type = doc->>'type' and number = num) then
      raise exception '% is already used. Set the next number in Settings.', num;
    end if;
    ws.counters := ws.counters || jsonb_build_object(series, n + 1);

    doc := doc || jsonb_build_object('status', 'issued', 'number', num, 'updatedAt', now());
    insert into public.documents (user_id, id, data) values (uid, (doc->>'id')::uuid, doc)
    on conflict (user_id, id) do update set data = excluded.data;

    if doc->>'type' = 'credit_note' and public.ik_over_credited(uid, inv.id) then
      raise exception 'This would credit more than the invoice, or an item that has already been credited.';
    end if;

    if pay is not null then
      if doc->>'type' <> 'invoice' or pay->>'documentId' is distinct from doc->>'id' or pay->>'kind' is distinct from 'payment'
         or (pay->>'amount')::bigint > (doc->'totals'->>'total')::bigint then
        raise exception 'The payment does not match the invoice.';
      end if;
      insert into public.payments (user_id, id, document_id, data)
      values (uid, (pay->>'id')::uuid, (doc->>'id')::uuid, pay);
    end if;
    issued := issued || jsonb_build_array(doc);
  end loop;
  update public.workspaces set counters = ws.counters, updated_at = now() where user_id = uid;
  return issued;
end $$;

create function public.cancel_document(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.ik_lock();
begin
  if not exists (select 1 from public.documents where user_id = uid and id = p_id and status not in ('draft', 'cancelled')) then
    raise exception 'Only issued documents can be cancelled.';
  end if;
  if trim(coalesce(p_reason, '')) = '' then raise exception 'Enter a reason.'; end if;
  if public.ik_credited(uid, p_id) > 0 then raise exception 'Cancel its credit notes first.'; end if;
  if public.ik_paid(uid, p_id) <> 0 then
    raise exception 'Payments are recorded on this invoice. Remove or refund them first, or issue a credit note.';
  end if;
  update public.documents
    set data = data || jsonb_build_object('status', 'cancelled', 'cancelReason', p_reason, 'updatedAt', now())
    where user_id = uid and id = p_id;
end $$;

create function public.set_quote_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.ik_lock();
begin
  if p_status not in ('issued', 'accepted', 'declined') then raise exception 'Unknown status.'; end if;
  update public.documents set data = data || jsonb_build_object('status', p_status, 'updatedAt', now())
    where user_id = uid and id = p_id and type = 'quote' and status not in ('draft', 'cancelled');
  if not found then raise exception 'Only a sent quote can be updated.'; end if;
end $$;

create function public.add_payment(p_payment jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.ik_lock();
  inv public.documents;
  amt bigint := (p_payment->>'amount')::bigint;
  paid bigint;
begin
  select * into inv from public.documents
    where user_id = uid and id = (p_payment->>'documentId')::uuid and type = 'invoice' and status = 'issued';
  if not found then raise exception 'Payments can only be added to issued invoices.'; end if;
  if exists (select 1 from public.payments where user_id = uid and id = (p_payment->>'id')::uuid) then return; end if;
  paid := public.ik_paid(uid, inv.id);
  if p_payment->>'kind' = 'refund' then
    if amt > paid then raise exception 'The refund is more than what has been received.'; end if;
  elsif amt > inv.total - public.ik_credited(uid, inv.id) - paid then
    raise exception 'This is more than the amount due.';
  end if;
  insert into public.payments (user_id, id, document_id, data) values (uid, (p_payment->>'id')::uuid, inv.id, p_payment);
end $$;

create function public.delete_payment(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.ik_lock(); doc uuid;
begin
  delete from public.payments where user_id = uid and id = p_id returning document_id into doc;
  if doc is not null and public.ik_paid(uid, doc) < 0 then raise exception 'Remove the refund first.'; end if;
end $$;

create function public.set_next_number(p_type text, p_prefix text, p_next int) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.ik_lock(); used bigint;
begin
  if p_next is null or p_next < 1 then raise exception 'Enter a whole number from 1.'; end if;
  if p_type is null or p_type not in ('invoice', 'credit_note', 'quote')
     or (p_prefix || greatest(p_next, 100)) is null or (p_prefix || greatest(p_next, 100)) !~ '^[A-Za-z0-9/-]{1,16}$' then
    raise exception 'Use up to 16 letters, digits, "-" and "/".';
  end if;
  select max(substr(number, length(p_prefix) + 1)::bigint) into used from public.documents
    where user_id = uid and type = p_type and left(number, length(p_prefix)) = p_prefix
      and substr(number, length(p_prefix) + 1) ~ '^\d{1,15}$';
  if p_next <= used then raise exception 'Numbers up to % are already used. Enter % or higher.', used, used + 1; end if;
  update public.workspaces set counters = counters || jsonb_build_object(p_type || ':' || p_prefix, p_next)
    where user_id = uid;
end $$;

/* Loads a backup into an account that has no documents yet. */
create function public.restore_workspace(p_workspace jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); bad text;
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  if jsonb_typeof(p_workspace->'counters') is distinct from 'object'
     or exists (select 1 from jsonb_each_text(p_workspace->'counters') c where c.value is null or c.value !~ '^[1-9]\d{0,8}$') then
    raise exception 'The numbering in this backup is damaged.';
  end if;
  perform public.ik_check_doc(v) from jsonb_array_elements(p_workspace->'documents') v;
  insert into public.workspaces (user_id, settings, counters)
  values (uid, p_workspace->'settings', p_workspace->'counters')
  on conflict (user_id) do nothing;
  perform public.ik_lock();
  if exists (select 1 from public.documents where user_id = uid) then
    raise exception 'Restore needs an empty workspace. This one already has documents.';
  end if;
  update public.workspaces set settings = p_workspace->'settings', counters = p_workspace->'counters' where user_id = uid;
  delete from public.customers where user_id = uid;
  delete from public.products where user_id = uid;
  insert into public.customers (user_id, id, data) select uid, (v->>'id')::uuid, v from jsonb_array_elements(p_workspace->'customers') v;
  insert into public.products  (user_id, id, data) select uid, (v->>'id')::uuid, v from jsonb_array_elements(p_workspace->'products') v;
  insert into public.documents (user_id, id, data) select uid, (v->>'id')::uuid, v from jsonb_array_elements(p_workspace->'documents') v;
  insert into public.payments  (user_id, id, document_id, data)
    select uid, (v->>'id')::uuid, (v->>'documentId')::uuid, v from jsonb_array_elements(p_workspace->'payments') v;

  select coalesce(d.number, 'a draft') into bad from public.documents d
    where d.user_id = uid and (
      (d.type = 'credit_note' and d.status <> 'draft' and not exists (
        select 1 from public.documents i where i.user_id = uid and i.id::text = d.ref_id and i.type = 'invoice' and i.status <> 'draft'))
      or ((d.type <> 'invoice' or d.status = 'draft') and exists (
        select 1 from public.payments p where p.user_id = uid and p.document_id = d.id))
      or (d.type = 'invoice' and (public.ik_over_credited(uid, d.id) or public.ik_paid(uid, d.id) < 0))
      or (d.type = 'invoice' and d.status = 'cancelled' and (public.ik_credited(uid, d.id) > 0 or public.ik_paid(uid, d.id) <> 0))
    ) limit 1;
  if found then raise exception 'The payments or credit notes of % do not add up.', bad; end if;
end $$;

create function public.erase_workspace() returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  -- Waits for a document being issued elsewhere, so that it is erased too.
  perform 1 from public.workspaces where user_id = uid for update;
  delete from public.documents where user_id = uid; -- payments follow
  delete from public.customers where user_id = uid;
  delete from public.products where user_id = uid;
  delete from public.workspaces where user_id = uid;
end $$;

-- Postgres lets everyone run new functions; allow only signed-in users, and only the API.
revoke execute on function
  public.ik_lock(), public.ik_resolve_prefix(text, date), public.ik_paid(uuid, uuid), public.ik_credited(uuid, uuid),
  public.ik_over_credited(uuid, uuid), public.ik_check_doc(jsonb), public.save_settings(jsonb), public.save_draft(jsonb), public.delete_draft(uuid), public.issue_documents(jsonb),
  public.cancel_document(uuid, text), public.set_quote_status(uuid, text), public.add_payment(jsonb),
  public.delete_payment(uuid), public.set_next_number(text, text, int), public.restore_workspace(jsonb), public.erase_workspace()
from public, anon, authenticated;
grant execute on function
  public.save_settings(jsonb), public.save_draft(jsonb), public.delete_draft(uuid), public.issue_documents(jsonb),
  public.cancel_document(uuid, text), public.set_quote_status(uuid, text), public.add_payment(jsonb),
  public.delete_payment(uuid), public.set_next_number(text, text, int), public.restore_workspace(jsonb), public.erase_workspace()
to authenticated;
