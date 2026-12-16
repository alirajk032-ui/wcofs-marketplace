-- =============================================================================
-- WORLD CLASS ONLINE FREE SHOP (WCOFS)
-- 010_audit_logs.sql  (corrected v3: adds retention and anonymisation)
-- Depends on: combined migration 001-009 (corrected v3) already applied.
-- =============================================================================
-- STATUS: UNTESTED. This file has NOT been run against any database and has
-- not been syntax-checked by a PostgreSQL server. Expect it may contain
-- errors. NOT PRODUCTION-READY.
--
-- What this adds:
--   * public.audit_logs: append-only record of who changed what and when.
--   * 15 row-change triggers on sensitive tables from 001-009 (+ the retention
--     settings table).
--   * Retention and anonymisation (see the RETENTION section near the end).
--   * Recursive redaction (objects and arrays, every depth) of sensitive keys.
--   * super_admin-only read access; service_role may insert server events.
--
-- COVERAGE OF TABLES WITHOUT AN AUDIT TRIGGER
--   Immutable by design (own record, blocked UPDATE/DELETE/TRUNCATE by
--   private.block_mutation):
--     ledger_entries             rows carry actor_id, source, created_at, memo
--     withdrawal_status_history  rows carry actor_id, from/to status, note
--   Limits of that cover: actor_id is nullable (a server-side writer in 011
--   must fill it); a superuser/table owner can disable triggers; and
--   withdrawal_status_history has no automatic writer yet (011).
--   payment_provider_events is NOT fully immutable (the purge guard allows one
--   UPDATE: raw_payload -> NULL), so it DOES get an audit trigger on UPDATE
--   below. Its inserts are the provider's event log itself.
--   NOT audited, left as an open decision (see risks in the delivery note):
--     fx_quotes, exchange_rate_snapshots, currencies, order_items,
--     profiles INSERT/DELETE, auth.users.
--
-- What this does NOT do:
--   * Retention is DISABLED until a super_admin sets periods with
--     public.update_audit_retention(); no period is chosen for you. The safety
--     floors (anonymise >= 30 days, delete >= 365 days) are MY rails, not your
--     policy. Erasing a person's data from audit logs is a legal decision: see
--     public.audit_anonymize_user() and its limits.
--   * Redaction is by KEY NAME only. A secret stored as a value under an
--     innocent key name is not detected.
--   * Business functions (place_order, request_withdrawal, ...) are 011.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- audit_logs
-- actor_id has NO foreign key on purpose: a FK with ON DELETE SET NULL would
-- try to UPDATE an append-only row when a user is deleted and fail.
--   actor_id   : trigger rows  -> auth.uid() of the signed-in caller; NULL when
--                                 the change came from service_role/postgres.
--                server rows  -> the user on whose behalf the server acted
--                                 (optional, supplied by service_role).
--   actor_role : ALWAYS derived inside the database (never client-supplied):
--                the effective database role ('authenticated', 'service_role',
--                'anon', or the login role such as 'postgres').
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id          bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_id    uuid,
  actor_role  text not null,
  action      text not null check (char_length(action) between 3 and 80),
  entity_type text not null check (char_length(entity_type) between 2 and 60),
  entity_id   text check (entity_id is null or char_length(entity_id) <= 200),
  old_data    jsonb check (old_data is null or jsonb_typeof(old_data) = 'object'),
  new_data    jsonb check (new_data is null or jsonb_typeof(new_data) = 'object'),
  metadata    jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  source      text not null default 'server' check (source in ('trigger', 'server')),
  anonymized_at timestamptz
);

create index audit_logs_by_entity on public.audit_logs (entity_type, entity_id, occurred_at desc);
create index audit_logs_by_actor  on public.audit_logs (actor_id, occurred_at desc);
create index audit_logs_by_time   on public.audit_logs (occurred_at desc);

-- Retention settings. NULL = that stage is disabled.
create table public.audit_retention_settings (
  id                   smallint primary key default 1 check (id = 1),
  anonymize_after_days integer check (anonymize_after_days is null or anonymize_after_days >= 30),
  delete_after_days    integer check (delete_after_days is null or delete_after_days >= 365),
  updated_at           timestamptz not null default now(),
  updated_by           uuid,
  check (delete_after_days is null or anonymize_after_days is null
         or delete_after_days > anonymize_after_days)
);
insert into public.audit_retention_settings (id) values (1);

-- Append-only for ALL roles EXCEPT two controlled maintenance operations that
-- are allowed only inside the retention functions below:
--   * UPDATE that only EMPTIES anonymisable columns and stamps anonymized_at;
--   * DELETE of rows older than the configured delete_after_days.
-- Both require the transaction-local flag wcofs.audit_maintenance = 'on' AND
-- that the executing role is the owner of audit_logs (so only the SECURITY
-- DEFINER functions can use it; any other role fails the owner check even if
-- it sets the flag). Anyone able to run SQL as the owner can of course still
-- alter anything. TRUNCATE stays blocked for everyone.
create or replace function private.audit_logs_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_owner text;
  v_days  integer;
begin
  if current_setting('wcofs.audit_maintenance', true) = 'on' then
    select pg_get_userbyid(c.relowner) into v_owner
      from pg_catalog.pg_class c where c.oid = 'public.audit_logs'::regclass;

    if current_user::text = v_owner then
      if tg_op = 'DELETE' then
        select s.delete_after_days into v_days
          from public.audit_retention_settings s where s.id = 1;
        if v_days is not null
           and old.occurred_at < now() - make_interval(days => v_days) then
          return old;
        end if;

      elsif tg_op = 'UPDATE' then
        if new.anonymized_at is not null
           and (new.id, new.occurred_at, new.actor_role, new.action,
                new.entity_type, new.source)
               is not distinct from
               (old.id, old.occurred_at, old.actor_role, old.action,
                old.entity_type, old.source)
           and (new.actor_id  is null or new.actor_id  is not distinct from old.actor_id)
           and (new.entity_id is null or new.entity_id is not distinct from old.entity_id)
           and (new.old_data  is null or new.old_data  is not distinct from old.old_data)
           and (new.new_data  is null or new.new_data  is not distinct from old.new_data)
           and (new.metadata = '{}'::jsonb or new.metadata is not distinct from old.metadata)
           and (old.anonymized_at is null
                or new.anonymized_at is not distinct from old.anonymized_at)
        then
          return new;
        end if;
      end if;
    end if;
  end if;

  raise exception 'table % is append-only: % is not allowed', tg_table_name, tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger audit_logs_append_only
  before update or delete on public.audit_logs
  for each row execute function private.audit_logs_guard();

create trigger audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function private.block_mutation();

-- ---------------------------------------------------------------------------
-- private.audit_actor_role()
-- Effective database role of the caller. current_setting('role') reflects the
-- SET ROLE that PostgREST performs per request, and is unchanged inside
-- SECURITY DEFINER functions; session_user is the fallback when no SET ROLE
-- is active (for example a direct SQL session).
-- ---------------------------------------------------------------------------
create or replace function private.audit_actor_role()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(nullif(current_setting('role', true), 'none'), ''),
    session_user::text
  );
$$;

revoke execute on function private.audit_actor_role() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- private.audit_redact(j, p_depth)
-- RECURSIVE redaction. Walks objects and arrays at every nesting level and
-- replaces the value of any key whose name matches the sensitive-key pattern
-- with "[redacted]". Matching is case-insensitive and substring-based, so it
-- deliberately over-redacts (e.g. access_token, Authorization, api-key).
-- Beyond 20 levels the subtree is replaced entirely (fail closed).
-- ---------------------------------------------------------------------------
create or replace function private.audit_redact(j jsonb, p_depth integer default 0)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_type text;
begin
  if j is null then
    return null;
  end if;

  if p_depth > 20 then
    return to_jsonb('[redacted: nesting too deep]'::text);
  end if;

  v_type := jsonb_typeof(j);

  if v_type = 'object' then
    return coalesce(
      (select jsonb_object_agg(
                e.key,
                case
                  when e.key ~* '(password|passwd|passphrase|secret|token|api[_-]?key|private[_-]?key|authorization|credential|cvv|cvc|card[_-]?number|account[_-]?number|routing[_-]?number|iban|kyb_reference|raw_payload|destination_address|vault_secret_id)'
                    then to_jsonb('[redacted]'::text)
                  else private.audit_redact(e.value, p_depth + 1)
                end)
         from jsonb_each(j) as e),
      '{}'::jsonb);

  elsif v_type = 'array' then
    return coalesce(
      (select jsonb_agg(private.audit_redact(a.value, p_depth + 1) order by a.ord)
         from jsonb_array_elements(j) with ordinality as a(value, ord)),
      '[]'::jsonb);

  else
    return j;  -- string, number, boolean, JSON null
  end if;
end;
$$;

revoke execute on function private.audit_redact(jsonb, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- private.audit_sanitize()
-- BEFORE INSERT on audit_logs, for every row from every writer:
--   * redacts old_data, new_data and metadata;
--   * fills actor_role from the database (a service_role insert cannot forge
--     it: actor_role is not in its INSERT grant, and 'server' rows are always
--     overwritten here).
-- SECURITY DEFINER so it works for any inserting role without extra grants.
-- ---------------------------------------------------------------------------
create or replace function private.audit_sanitize()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.old_data := private.audit_redact(new.old_data);
  new.new_data := private.audit_redact(new.new_data);
  new.metadata := private.audit_redact(new.metadata);

  if new.source = 'server' or new.actor_role is null then
    new.actor_role := private.audit_actor_role();
  end if;

  return new;
end;
$$;

create trigger audit_logs_sanitize
  before insert on public.audit_logs
  for each row execute function private.audit_sanitize();

-- ---------------------------------------------------------------------------
-- private.audit_row_change()
-- Generic AFTER row trigger. For UPDATE it stores only the changed columns
-- (old and new values) and skips updates that changed nothing except
-- updated_at. On profiles only account_status is ever recorded (avoids logging
-- display names and other personal data). SECURITY DEFINER so it can insert
-- although clients hold no INSERT privilege on audit_logs. If the audit insert
-- fails, the original statement fails too (intended: no unaudited changes).
-- ---------------------------------------------------------------------------
create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row      jsonb;
  v_old      jsonb;
  v_new      jsonb;
  v_old_diff jsonb;
  v_new_diff jsonb;
  v_id       text;
begin
  if tg_op = 'INSERT' then
    v_new := to_jsonb(new);
    v_row := v_new;

  elsif tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);
    v_row := v_new;

    select jsonb_object_agg(e.key, e.value)
      into v_new_diff
      from jsonb_each(v_new) as e
     where e.key <> 'updated_at'
       and (tg_table_name <> 'profiles' or e.key = 'account_status')
       and (v_old -> e.key) is distinct from e.value;

    if v_new_diff is null then
      return null;  -- nothing material changed
    end if;

    -- Old values for exactly the changed keys. Iterating jsonb_each (which has
    -- named columns key/value) avoids the set-returning-scalar alias problem.
    select jsonb_object_agg(d.key, v_old -> d.key)
      into v_old_diff
      from jsonb_each(v_new_diff) as d;

    v_old := v_old_diff;
    v_new := v_new_diff;

  else  -- DELETE
    v_old := to_jsonb(old);
    v_row := v_old;
  end if;

  v_id := coalesce(
            v_row ->> 'id',
            v_row ->> 'network',
            nullif(concat_ws(':', v_row ->> 'user_id', v_row ->> 'role'), '')
          );

  insert into public.audit_logs
    (actor_id, actor_role, action, entity_type, entity_id,
     old_data, new_data, source)
  values
    (auth.uid(),
     private.audit_actor_role(),
     lower(tg_table_name || '.' || tg_op),
     tg_table_name,
     v_id,
     v_old,
     v_new,
     'trigger');

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Audit triggers (14). Named zz_audit_* so they sort after other triggers.
-- ---------------------------------------------------------------------------

-- 1. profiles: only account_status changes
create trigger zz_audit_profiles
  after update of account_status on public.profiles
  for each row execute function private.audit_row_change();

-- 2.
create trigger zz_audit_admin_roles
  after insert or update or delete on public.admin_roles
  for each row execute function private.audit_row_change();

-- 3.
create trigger zz_audit_seller_applications
  after insert or update or delete on public.seller_applications
  for each row execute function private.audit_row_change();

-- 4.
create trigger zz_audit_sellers
  after insert or update or delete on public.sellers
  for each row execute function private.audit_row_change();

-- 5.
create trigger zz_audit_categories
  after insert or update or delete on public.categories
  for each row execute function private.audit_row_change();

-- 6.
create trigger zz_audit_products
  after insert or update or delete on public.products
  for each row execute function private.audit_row_change();

-- 7.
create trigger zz_audit_orders
  after insert or update or delete on public.orders
  for each row execute function private.audit_row_change();

-- 8.
create trigger zz_audit_payments
  after insert or update or delete on public.payments
  for each row execute function private.audit_row_change();

-- 9. payment_provider_events: UPDATE only (the controlled raw_payload purge).
--    raw_payload is redacted by key name before it reaches audit_logs.
create trigger zz_audit_payment_provider_events
  after update on public.payment_provider_events
  for each row execute function private.audit_row_change();

-- 10.
create trigger zz_audit_platform_settings
  after insert or update or delete on public.platform_settings
  for each row execute function private.audit_row_change();

-- 11.
create trigger zz_audit_withdrawal_network_fees
  after insert or update or delete on public.withdrawal_network_fees
  for each row execute function private.audit_row_change();

-- 12.
create trigger zz_audit_payout_methods
  after insert or update or delete on public.payout_methods
  for each row execute function private.audit_row_change();

-- 13.
create trigger zz_audit_seller_payout_accounts
  after insert or update or delete on public.seller_payout_accounts
  for each row execute function private.audit_row_change();

-- 14.
create trigger zz_audit_withdrawal_requests
  after insert or update or delete on public.withdrawal_requests
  for each row execute function private.audit_row_change();

-- ---------------------------------------------------------------------------
-- Privileges and RLS
-- ---------------------------------------------------------------------------
alter table public.audit_logs enable row level security;

revoke all on public.audit_logs from public, anon, authenticated, service_role;

-- Reads are filtered to super_admin ONLY by the policy below.
grant select on public.audit_logs to authenticated;

-- service_role (trusted server code): read, and insert server-side events.
-- actor_role, source and occurred_at are NOT insertable (derived/defaulted);
-- no UPDATE/DELETE/TRUNCATE privilege, and triggers block them regardless.
grant select on public.audit_logs to service_role;
grant insert (actor_id, action, entity_type, entity_id,
              old_data, new_data, metadata)
  on public.audit_logs to service_role;

-- Exactly one policy. No INSERT/UPDATE/DELETE policy exists for any client
-- role. finance_reviewer and every other role get NO access.
create policy audit_logs_super_admin_read on public.audit_logs
  for select to authenticated
  using (private.has_role('super_admin'));

-- ---------------------------------------------------------------------------
-- Identity-sequence permissions.
-- Supabase default privileges can grant new sequences (including identity
-- sequences) to anon/authenticated. Identity inserts do not need sequence
-- privileges, so revoke them. This also covers the three identity sequences
-- created in 007-009 (payment_provider_events, ledger_entries,
-- withdrawal_status_history). service_role is left unchanged.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  s text;
begin
  foreach t in array array[
    'audit_logs', 'payment_provider_events', 'ledger_entries',
    'withdrawal_status_history'
  ] loop
    s := pg_get_serial_sequence('public.' || t, 'id');
    if s is not null then
      execute format('revoke all on sequence %s from public, anon, authenticated', s);
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- RETENTION AND ANONYMISATION
-- ---------------------------------------------------------------------------

-- 15th audit trigger: changes to the retention settings are themselves audited.
create trigger zz_audit_audit_retention_settings
  after insert or update or delete on public.audit_retention_settings
  for each row execute function private.audit_row_change();

alter table public.audit_retention_settings enable row level security;
revoke all on public.audit_retention_settings from public, anon, authenticated, service_role;
grant select on public.audit_retention_settings to authenticated, service_role;

create policy audit_retention_super_admin_read on public.audit_retention_settings
  for select to authenticated
  using (private.has_role('super_admin'));

-- update_audit_retention: super_admin only. Both values are SET exactly as
-- given (NULL disables that stage). Floors and ordering are table CHECKs.
create or replace function public.update_audit_retention(
  p_anonymize_after_days integer,
  p_delete_after_days    integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required' using errcode = 'insufficient_privilege';
  end if;

  update public.audit_retention_settings
     set anonymize_after_days = p_anonymize_after_days,
         delete_after_days    = p_delete_after_days,
         updated_at           = now(),
         updated_by           = auth.uid()
   where id = 1;
end;
$$;

-- audit_apply_retention: server only. Stage 1 anonymises rows older than
-- anonymize_after_days (actor_id, old/new data and metadata are emptied; the
-- action, entity type/id, role and timestamps stay). Stage 2 deletes rows older
-- than delete_after_days. Each stage handles at most p_batch rows per call, so
-- run it repeatedly (the daily job does) when there is a backlog.
create or replace function public.audit_apply_retention(p_batch integer default 10000)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s     public.audit_retention_settings%rowtype;
  v_batch integer := greatest(1, least(coalesce(p_batch, 10000), 100000));
  v_anon  bigint := 0;
  v_del   bigint := 0;
begin
  if private.audit_actor_role() in ('anon', 'authenticated') then
    raise exception 'audit_apply_retention is server-only' using errcode = 'insufficient_privilege';
  end if;

  select * into v_s from public.audit_retention_settings where id = 1 for update;
  if v_s.anonymize_after_days is null and v_s.delete_after_days is null then
    return jsonb_build_object('enabled', false, 'anonymized', 0, 'deleted', 0);
  end if;

  perform set_config('wcofs.audit_maintenance', 'on', true);

  if v_s.anonymize_after_days is not null then
    update public.audit_logs a
       set actor_id = null, old_data = null, new_data = null,
           metadata = '{}'::jsonb, anonymized_at = now()
     where a.id in (select x.id from public.audit_logs x
                     where x.anonymized_at is null
                       and x.occurred_at < now() - make_interval(days => v_s.anonymize_after_days)
                     order by x.id limit v_batch);
    get diagnostics v_anon = row_count;
  end if;

  if v_s.delete_after_days is not null then
    delete from public.audit_logs a
     where a.id in (select x.id from public.audit_logs x
                     where x.occurred_at < now() - make_interval(days => v_s.delete_after_days)
                     order by x.id limit v_batch);
    get diagnostics v_del = row_count;
  end if;

  perform set_config('wcofs.audit_maintenance', 'off', true);

  if v_anon + v_del > 0 then
    insert into public.audit_logs (action, entity_type, metadata, source)
    values ('audit.retention_run', 'audit_logs',
            jsonb_build_object('anonymized', v_anon, 'deleted', v_del), 'server');
  end if;

  return jsonb_build_object('enabled', true, 'anonymized', v_anon, 'deleted', v_del);
end;
$$;

-- audit_anonymize_user: server only, for a verified erasure request. Empties
-- the user's id from actor_id/entity_id and empties old/new data and metadata
-- of any row whose JSON mentions that user id. The user id is NOT written to
-- the run log. LIMITS: it cannot find personal data that is not the user id
-- (names, emails or addresses inside payloads); the time-based stage above
-- empties those payloads once they age out. Whether staff accountability
-- records may be anonymised at all is a legal decision for you to make.
create or replace function public.audit_anonymize_user(p_user uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_txt  text := p_user::text;
  v_rows bigint;
begin
  if private.audit_actor_role() in ('anon', 'authenticated') then
    raise exception 'audit_anonymize_user is server-only' using errcode = 'insufficient_privilege';
  end if;
  if p_user is null then
    raise exception 'user id required' using errcode = 'invalid_parameter_value';
  end if;

  perform set_config('wcofs.audit_maintenance', 'on', true);

  update public.audit_logs a
     set actor_id  = case when a.actor_id = p_user then null else a.actor_id end,
         entity_id = case when a.entity_id = v_txt or a.entity_id like v_txt || ':%'
                          then null else a.entity_id end,
         old_data  = case when position(v_txt in coalesce(a.old_data::text, '')) > 0
                          then null else a.old_data end,
         new_data  = case when position(v_txt in coalesce(a.new_data::text, '')) > 0
                          then null else a.new_data end,
         metadata  = case when position(v_txt in a.metadata::text) > 0
                          then '{}'::jsonb else a.metadata end,
         anonymized_at = coalesce(a.anonymized_at, now())
   where a.actor_id = p_user
      or a.entity_id = v_txt
      or a.entity_id like v_txt || ':%'
      or position(v_txt in coalesce(a.old_data::text, '')) > 0
      or position(v_txt in coalesce(a.new_data::text, '')) > 0
      or position(v_txt in a.metadata::text) > 0;
  get diagnostics v_rows = row_count;

  perform set_config('wcofs.audit_maintenance', 'off', true);

  insert into public.audit_logs (action, entity_type, metadata, source)
  values ('audit.user_anonymized', 'audit_logs',
          jsonb_build_object('rows', v_rows), 'server');

  return v_rows;
end;
$$;

revoke execute on function public.update_audit_retention(integer, integer)
  from public, anon, authenticated;
grant  execute on function public.update_audit_retention(integer, integer) to authenticated;

revoke execute on function public.audit_apply_retention(integer)
  from public, anon, authenticated;
grant  execute on function public.audit_apply_retention(integer) to service_role;

revoke execute on function public.audit_anonymize_user(uuid)
  from public, anon, authenticated;
grant  execute on function public.audit_anonymize_user(uuid) to service_role;

-- Daily job (only when pg_cron is installed). Does nothing until retention
-- periods are configured.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('wcofs_audit_retention', '17 3 * * *',
                          'select public.audit_apply_retention(10000)');
  else
    raise notice 'pg_cron is not installed: schedule public.audit_apply_retention() from a server-side scheduler instead';
  end if;
end;
$$;

commit;

-- =============================================================================
-- READ-ONLY CHECKS TO RUN MANUALLY AFTER APPLYING (not executed by this file)
--
--   -- 1. Audit triggers (expect 15 rows):
--   select c.relname, t.tgname
--   from pg_trigger t join pg_class c on c.oid = t.tgrelid
--   where t.tgname like 'zz_audit_%' and not t.tgisinternal
--   order by 1;
--
--   -- 2. Table privileges (expect only: authenticated SELECT, service_role
--   --    SELECT; nothing for anon/public):
--   select grantee, privilege_type
--   from information_schema.role_table_grants
--   where table_schema = 'public' and table_name = 'audit_logs'
--   order by 1, 2;
--
--   -- 3. Column privileges for service_role (expect INSERT on exactly:
--   --    actor_id, action, entity_type, entity_id, old_data, new_data,
--   --    metadata):
--   select column_name, privilege_type
--   from information_schema.column_privileges
--   where table_schema = 'public' and table_name = 'audit_logs'
--     and grantee = 'service_role' and privilege_type = 'INSERT'
--   order by 1;
--
--   -- 4. RLS on (expect t) and exactly one policy:
--   select relrowsecurity from pg_class where oid = 'public.audit_logs'::regclass;
--   select policyname, cmd, roles from pg_policies where tablename = 'audit_logs';
--
--   -- 5. Redaction smoke test (pure SELECT). Expect api_key, token and
--   --    Authorization values replaced by "[redacted]"; "ok" values kept:
--   select private.audit_redact(
--     '{"ok":1,"a":{"api_key":"x","b":[{"token":"y","ok":2},"plain"]},"Authorization":"z"}'::jsonb);
-- =============================================================================
