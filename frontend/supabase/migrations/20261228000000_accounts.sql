-- Accounts in public use: an activity log, a storage quota, account deletion and a health check.

-- Activity log ----------------------------------------------------------------
-- Written by triggers, so no caller can skip it. Users can read their own entries, never change them.
-- It goes only when the account itself is deleted.

create table public.audit_log (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  at          timestamptz not null default now(),
  action      text not null,
  document_id uuid,
  number      text,
  amount      bigint
);
create index audit_log_user on public.audit_log (user_id, id desc);
alter table public.audit_log enable row level security;
create policy own_rows on public.audit_log for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;

create function public.ik_log_document() returns trigger
language plpgsql security definer set search_path = '' as $$
declare what text;
begin
  if current_setting('ik.quiet', true) = '1' or new.status = 'draft' then return null; end if;
  if tg_op = 'INSERT' or old.status = 'draft' then what := new.type || '_issued';
  elsif new.status = 'issued' and old.status <> 'issued' then what := new.type || '_reopened';
  elsif new.status <> old.status then what := new.type || '_' || new.status;
  else return null; end if;
  insert into public.audit_log (user_id, action, document_id, number, amount)
  values (new.user_id, what, new.id, new.number, new.total);
  return null;
end $$;
create trigger log_document after insert or update on public.documents
  for each row execute function public.ik_log_document();

create function public.ik_log_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p public.payments := coalesce(new, old); num text;
begin
  if current_setting('ik.quiet', true) = '1' then return null; end if;
  select number into num from public.documents where user_id = p.user_id and id = p.document_id;
  -- Not found: the payment is going together with its document or account.
  if found then
    insert into public.audit_log (user_id, action, document_id, number, amount)
    values (p.user_id, p.kind || case tg_op when 'INSERT' then '_recorded' else '_removed' end, p.document_id, num, p.amount);
  end if;
  return null;
end $$;
create trigger log_payment after insert or delete on public.payments
  for each row execute function public.ik_log_payment();

-- Restoring and erasing are one entry each, not one per document.
alter function public.restore_workspace(jsonb) rename to ik_restore;
alter function public.erase_workspace() rename to ik_erase;

create function public.restore_workspace(p_workspace jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('ik.quiet', '1', true);
  perform public.ik_restore(p_workspace);
  perform set_config('ik.quiet', '', true);
  insert into public.audit_log (user_id, action) values (auth.uid(), 'workspace_restored');
end $$;

create function public.erase_workspace() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('ik.quiet', '1', true);
  perform public.ik_erase();
  perform set_config('ik.quiet', '', true);
  -- Erasing must work even when the log is full.
  if coalesce((select bytes from public.usage where user_id = auth.uid()), 0) < 54000000 then
    insert into public.audit_log (user_id, action) values (auth.uid(), 'workspace_erased');
  end if;
end $$;

-- Moving a series forward leaves a gap that an accountant may ask about.
alter function public.set_next_number(text, text, int) rename to ik_set_next_number;
create function public.set_next_number(p_type text, p_prefix text, p_next int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.ik_set_next_number(p_type, p_prefix, p_next);
  insert into public.audit_log (user_id, action, number) values (auth.uid(), 'numbering_changed', p_prefix || lpad(p_next::text, greatest(3, length(p_next::text)), '0'));
end $$;

-- Storage quota ---------------------------------------------------------------
-- One account must not be able to fill the shared database. A running total per user keeps the
-- check as fast for a large account as for a new one.

create table public.usage (
  user_id uuid primary key references auth.users(id) on delete cascade,
  bytes   bigint not null default 0
);
alter table public.usage enable row level security; -- No policy: only the functions below use it.
revoke all on public.usage from anon, authenticated;

/* Text size rather than size on disk, which changes with compression, so that deleting gives back what adding took. */
create function public.ik_row_bytes(r jsonb) returns bigint
language sql immutable set search_path = '' as $$ select octet_length(coalesce(r->>'data', '')) + 300 $$;

create function public.ik_count_usage() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u record;
begin
  -- Each branch may only name the table that its trigger provides.
  if tg_op = 'INSERT' then
    for u in select n.user_id, sum(public.ik_row_bytes(to_jsonb(n))) as delta from new_rows n group by 1 loop
      insert into public.usage as t (user_id, bytes) values (u.user_id, u.delta)
        on conflict (user_id) do update set bytes = t.bytes + excluded.bytes;
      perform public.ik_check_quota(u.user_id, tg_table_name = 'audit_log');
    end loop;
  elsif tg_op = 'UPDATE' then
    for u in select x.user_id, sum(x.b) as delta from (
        select n.user_id, public.ik_row_bytes(to_jsonb(n)) as b from new_rows n
        union all select o.user_id, -public.ik_row_bytes(to_jsonb(o)) from old_rows o) x group by 1 loop
      update public.usage set bytes = bytes + u.delta where user_id = u.user_id;
      if u.delta > 1000 then perform public.ik_check_quota(u.user_id, false); end if; -- Cancelling must stay possible.
    end loop;
  else
    -- A plain update: when the account itself is being deleted, its total may already be gone.
    for u in select o.user_id, sum(public.ik_row_bytes(to_jsonb(o))) as delta from old_rows o group by 1 loop
      update public.usage set bytes = greatest(0, bytes - u.delta) where user_id = u.user_id;
    end loop;
  end if;
  return null;
end $$;

/* 50 MB of records, about 15,000 invoices. The log may go a little further, so that a full account can still cancel. */
create function public.ik_check_quota(uid uuid, is_log boolean) returns void
language plpgsql stable set search_path = '' as $$
begin
  if (select bytes from public.usage where user_id = uid) > (case when is_log then 55000000 else 50000000 end) then
    raise exception 'This account has used its 50 MB of storage. Download a backup, then remove records you no longer need.';
  end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array['documents', 'payments', 'customers', 'products', 'audit_log'] loop
    execute format('create trigger usage_insert after insert on public.%I referencing new table as new_rows for each statement execute function public.ik_count_usage()', t);
    execute format('create trigger usage_update after update on public.%I referencing new table as new_rows old table as old_rows for each statement execute function public.ik_count_usage()', t);
    execute format('create trigger usage_delete after delete on public.%I referencing old table as old_rows for each statement execute function public.ik_count_usage()', t);
    execute format('insert into public.usage as u (user_id, bytes) select r.user_id, sum(public.ik_row_bytes(to_jsonb(r))) from public.%I r group by 1
                    on conflict (user_id) do update set bytes = u.bytes + excluded.bytes', t);
  end loop;
end $$;

-- Account deletion ------------------------------------------------------------
-- Every table refers to auth.users with "on delete cascade", so this removes all of the user's data.

create function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  perform set_config('ik.quiet', '1', true);
  delete from auth.users where id = auth.uid();
end $$;

-- Health check ----------------------------------------------------------------

create function public.ping() returns text language sql stable set search_path = '' as $$ select 'ok'::text $$;

-- Batches from version 1 are history; nothing writes them any more.
drop policy if exists "insert_own_batches" on public.invoice_batches;

revoke execute on function
  public.ik_restore(jsonb), public.ik_erase(), public.ik_log_document(), public.ik_log_payment(),
  public.ik_set_next_number(text, text, int), public.set_next_number(text, text, int),
  public.ik_row_bytes(jsonb), public.ik_count_usage(), public.ik_check_quota(uuid, boolean),
  public.restore_workspace(jsonb), public.erase_workspace(), public.delete_account(), public.ping()
from public, anon, authenticated;
grant execute on function public.restore_workspace(jsonb), public.erase_workspace(), public.delete_account(), public.set_next_number(text, text, int) to authenticated;
grant execute on function public.ping() to anon, authenticated;
