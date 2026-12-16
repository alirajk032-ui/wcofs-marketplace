-- =============================================================================
-- WORLD CLASS ONLINE FREE SHOP (WCOFS)
-- 011_business_functions.sql  (corrected v2, after the cross-migration audit)
-- =============================================================================
-- STATUS: UNTESTED. This file has NOT been run against any database and has
-- not been executed or syntax-checked by a PostgreSQL server. Expect errors.
-- It is NOT production-ready and has had no independent security review.
-- (Only the Tron base58 checksum ALGORITHM was checked, in Python, outside
--  PostgreSQL. The SQL implementation of it is untested.)
--
-- DEPENDENCIES (must already exist)
--   001-009 combined migration, corrected v4 (v3 plus the products column-grant
--     fix): private.has_role, private.my_seller_id, private.available_balance,
--     private.block_mutation and every table from 002-009.
--   010_audit_logs.sql corrected v3: private.audit_actor_role(),
--     private.audit_row_change(), public.audit_logs.
--   Supabase: auth.uid(); roles anon, authenticated, service_role. The functions
--     must be owned by the same role as the tables (normally postgres) so that
--     SECURITY DEFINER can write to them.
--   Optional: the pg_cron extension, for the automatic expiry job. Without it
--     the job is simply not scheduled; call public.expire_unpaid_orders() from
--     any server-side scheduler instead.
--
-- DATA THAT MUST BE PROVIDED BY SERVER-SIDE CODE (not part of this file)
--   * exchange_rate_snapshots rows (incl. USD = 1 if USD checkout is offered).
--   * payment_provider_events rows written by the webhook handler AFTER it has
--     verified the provider signature, in this NORMALISED CONTRACT:
--       payment:  signature_valid = true, event_type = 'payment.succeeded',
--                 redacted_payload = {"status":"succeeded","order_id":"<uuid>",
--                   "provider_payment_id":"...","amount_minor":<bigint>,
--                   "currency":"<ISO 4217>","provider_fee_minor":<bigint, opt>}
--       refund:   signature_valid = true, event_type = 'payment.refunded',
--                 redacted_payload = {"status":"refunded",
--                   "provider_payment_id":"...","provider_refund_id":"...",
--                   "amount_minor":<bigint>,"currency":"<ISO 4217>"}
--   * withdrawal-purpose fx_quotes (see request_withdrawal for the matching rule).
--   * payout accounts' is_verified = true and payout_methods.is_connected = true.
--
-- BUSINESS RULES I HAD TO ASSUME (confirm or change before relying on them)
--   * Checkout quote lifetime 15 minutes, rounded UP to the local minor unit.
--   * Seller credit per order line: sale_gross, minus marketplace_fee_pct,
--     minus fx_fee_pct (only when the payment currency is not USD), minus a
--     pro-rata share of the provider fee.
--   * Local withdrawal fee = amount * (payout_methods.fee_pct +
--     platform_settings.payout_spread_pct) / 100; USDT fee_usdt = 0 plus the
--     network fee. The withdrawal quote's usdt_amount must equal net_usdt.
--   * Seller country must equal payout method country.
--   * REFUNDS (new in v2): full refunds only. A refund reverses the seller's
--     whole NET credit for each line (the seller's ledger for that line returns
--     to zero, i.e. fees are returned). Stock is NOT restocked on refund. If the
--     seller already withdrew the money, their available balance can go
--     negative; that blocks further withdrawals until recovered.
--   * LATE / DUPLICATE PAYMENTS (new in v2): a payment that arrives for a
--     cancelled order, or for an order that is already paid/fulfilled/refunded,
--     is recorded in payments (when the currency and amount allow it) and in
--     payment_exceptions, credits NO seller, and does not reopen the order.
--     Finance must refund it. Payments that cannot be applied for another
--     reason (amount/currency/quote mismatch, unknown order) are recorded only
--     in payment_exceptions.
--   * ORDER EXPIRY (new in v2): disabled until a super_admin sets
--     order_expiry_settings.unpaid_ttl_minutes (15..10080). The 15-minute floor
--     is MY safety rail (the checkout quote lasts 15 minutes); no default
--     period is chosen for you. Expired orders become status 'cancelled'.
--   * products.listing_currency / listing_amount_minor are display-only.
--
-- actor_id / source CONVENTIONS
--   ledger_entries: payment credits and refund reversals actor_id NULL (system),
--     source payment_verified; withdrawal hold actor_id = seller's auth uid,
--     source withdrawal_request; withdrawal release actor_id = reviewer's auth
--     uid, source withdrawal_review.
--   withdrawal_status_history (column "source" added below): creation row
--     actor_id = seller's auth uid, source withdrawal_request; later changes
--     actor_id = auth.uid() (NULL for service_role), source withdrawal_review.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 0. Schema additions
-- ---------------------------------------------------------------------------

-- ADD COLUMN does not fire the append-only row triggers.
alter table public.withdrawal_status_history
  add column source text not null default 'withdrawal_request'
  check (source in ('withdrawal_request', 'withdrawal_review', 'system'));

alter table public.payments
  add column provider_event_id bigint references public.payment_provider_events (id),
  add column refunded_at       timestamptz,
  add column provider_refund_id text
    check (provider_refund_id is null or char_length(provider_refund_id) between 1 and 200);

-- Idempotency: key plus a fingerprint of the request, so a key reused with
-- different parameters is rejected instead of silently replaying the old result.
alter table public.orders
  add column idempotency_key text
    check (idempotency_key is null or char_length(idempotency_key) between 8 and 100),
  add column request_hash text;

alter table public.withdrawal_requests
  add column idempotency_key text
    check (idempotency_key is null or char_length(idempotency_key) between 8 and 100),
  add column request_hash text;

create unique index orders_buyer_idempotency
  on public.orders (buyer_id, idempotency_key) where idempotency_key is not null;
create unique index withdrawals_seller_idempotency
  on public.withdrawal_requests (seller_id, idempotency_key) where idempotency_key is not null;

-- An fx quote can be consumed at most once.
create unique index orders_quote_unique
  on public.orders (quote_id) where quote_id is not null;
create unique index withdrawals_quote_unique
  on public.withdrawal_requests (quote_id) where quote_id is not null;

-- Payments that could not be (fully) applied and need a human.
create table public.payment_exceptions (
  id                uuid primary key default gen_random_uuid(),
  provider_event_id bigint not null unique references public.payment_provider_events (id),
  order_id          uuid references public.orders (id),
  payment_id        uuid references public.payments (id),
  reason            text not null check (reason in (
                      'order_cancelled', 'duplicate_payment',
                      'amount_or_currency_mismatch', 'quote_inconsistent',
                      'demo_rate_blocked', 'order_not_payable', 'payment_id_conflict')),
  status            text not null default 'open' check (status in ('open', 'refunded', 'dismissed')),
  detail            text check (detail is null or char_length(detail) <= 500),
  created_at        timestamptz not null default now(),
  resolved_at       timestamptz,
  resolved_by       uuid references auth.users (id),
  resolution_note   text check (resolution_note is null or char_length(resolution_note) <= 500)
);

create index payment_exceptions_open on public.payment_exceptions (status, created_at);

-- Unpaid-order expiry setting. NULL = automatic expiry disabled (no default
-- period is imposed on you).
create table public.order_expiry_settings (
  id                smallint primary key default 1 check (id = 1),
  unpaid_ttl_minutes integer check (unpaid_ttl_minutes is null
                                    or unpaid_ttl_minutes between 15 and 10080),
  updated_at        timestamptz not null default now(),
  updated_by        uuid
);
insert into public.order_expiry_settings (id) values (1);

alter table public.payment_exceptions    enable row level security;
alter table public.order_expiry_settings enable row level security;

revoke all on public.payment_exceptions, public.order_expiry_settings
  from public, anon, authenticated, service_role;

-- Reads only. All writes happen inside the SECURITY DEFINER functions below.
grant select on public.payment_exceptions    to authenticated, service_role;
grant select on public.order_expiry_settings to authenticated, service_role;

create policy payment_exceptions_finance_read on public.payment_exceptions
  for select to authenticated
  using (private.has_role('finance_reviewer'));

create policy order_expiry_settings_super_admin_read on public.order_expiry_settings
  for select to authenticated
  using (private.has_role('super_admin'));

create trigger zz_audit_payment_exceptions
  after insert or update or delete on public.payment_exceptions
  for each row execute function private.audit_row_change();

create trigger zz_audit_order_expiry_settings
  after insert or update or delete on public.order_expiry_settings
  for each row execute function private.audit_row_change();


-- ---------------------------------------------------------------------------
-- 1. Integrity triggers
-- ---------------------------------------------------------------------------

-- 1a. withdrawal_requests: valid status transitions only, 'rejected' needs its
--     release ledger row, 'completed' needs a reference, financial fields are
--     immutable. Applies to ALL roles, including service_role.
create or replace function private.withdrawal_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    if not (
         (old.status = 'pending_review' and new.status in ('approved', 'rejected'))
      or (old.status = 'approved'       and new.status in ('completed', 'rejected'))
    ) then
      raise exception 'invalid withdrawal status transition % -> %', old.status, new.status
        using errcode = 'check_violation';
    end if;

    if new.status = 'rejected' and not exists (
         select 1 from public.ledger_entries l
          where l.entry_key = 'wd:' || old.id::text || ':release') then
      raise exception 'a rejected withdrawal requires its release ledger entry'
        using errcode = 'check_violation';
    end if;

    if new.status = 'completed' and new.completion_reference is null then
      raise exception 'a completed withdrawal requires completion_reference'
        using errcode = 'check_violation';
    end if;
  end if;

  if (new.reference, new.seller_id, new.method, new.amount_usdt, new.fee_usdt,
      new.net_usdt, new.network, new.destination_address, new.network_fee_usdt,
      new.payout_account_id, new.currency, new.quote_id, new.local_amount_minor,
      new.idempotency_key, new.request_hash)
     is distinct from
     (old.reference, old.seller_id, old.method, old.amount_usdt, old.fee_usdt,
      old.net_usdt, old.network, old.destination_address, old.network_fee_usdt,
      old.payout_account_id, old.currency, old.quote_id, old.local_amount_minor,
      old.idempotency_key, old.request_hash)
  then
    raise exception 'withdrawal financial fields are immutable'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

create trigger withdrawals_guard
  before update on public.withdrawal_requests
  for each row execute function private.withdrawal_guard();

-- 1b. Automatic withdrawal_status_history rows (SECURITY DEFINER: clients hold
--     no INSERT grant on the history table).
create or replace function private.withdrawal_history_writer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.withdrawal_status_history
      (withdrawal_id, from_status, to_status, actor_id, note, source)
    values
      (new.id, null, new.status, auth.uid(), null, 'withdrawal_request');

  elsif new.status is distinct from old.status then
    insert into public.withdrawal_status_history
      (withdrawal_id, from_status, to_status, actor_id, note, source)
    values
      (new.id, old.status, new.status, auth.uid(), new.review_note, 'withdrawal_review');
  end if;

  return null;
end;
$$;

create trigger withdrawals_history
  after insert or update of status on public.withdrawal_requests
  for each row execute function private.withdrawal_history_writer();

-- 1c. Ledger backstop: a withdrawal_hold may never push the available balance
--     below zero, whichever code path inserts it. Locks the seller row first;
--     NO KEY UPDATE does not block ledger credits.
create or replace function private.ledger_hold_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.sellers s where s.id = new.seller_id for no key update;

  if private.available_balance(new.seller_id) + new.amount_usdt < 0 then
    raise exception 'withdrawal hold would make the available balance negative'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

create trigger ledger_hold_guard
  before insert on public.ledger_entries
  for each row when (new.entry_type = 'withdrawal_hold')
  execute function private.ledger_hold_guard();

-- 1d. orders: identity and money fields are immutable; only valid status moves.
create or replace function private.order_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.order_ref, new.buyer_id, new.display_currency, new.quote_id,
      new.total_usdt, new.total_local_minor, new.created_at,
      new.idempotency_key, new.request_hash)
     is distinct from
     (old.id, old.order_ref, old.buyer_id, old.display_currency, old.quote_id,
      old.total_usdt, old.total_local_minor, old.created_at,
      old.idempotency_key, old.request_hash)
  then
    raise exception 'order identity and money fields are immutable'
      using errcode = 'check_violation';
  end if;

  if new.status is distinct from old.status and not (
       (old.status = 'pending_payment' and new.status in ('paid', 'cancelled'))
    or (old.status = 'paid'            and new.status in ('fulfilled', 'refunded'))
    or (old.status = 'fulfilled'       and new.status = 'refunded')
  ) then
    raise exception 'invalid order status transition % -> %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  if new.paid_at is distinct from old.paid_at
     and not (old.paid_at is null and new.status = 'paid') then
    raise exception 'paid_at may only be set when the order becomes paid'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

create trigger orders_guard
  before update on public.orders
  for each row execute function private.order_guard();

-- 1e. payments: immutable except the one-way succeeded -> refunded move.
create or replace function private.payment_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.order_id, new.quote_id, new.provider, new.provider_payment_id,
      new.currency, new.amount_local_minor, new.amount_usdt,
      new.verified_rate_units_per_usdt, new.rate_source, new.rate_is_live,
      new.provider_fee_local_minor, new.provider_fee_usdt, new.verified_at,
      new.recorded_at, new.provider_event_id)
     is distinct from
     (old.id, old.order_id, old.quote_id, old.provider, old.provider_payment_id,
      old.currency, old.amount_local_minor, old.amount_usdt,
      old.verified_rate_units_per_usdt, old.rate_source, old.rate_is_live,
      old.provider_fee_local_minor, old.provider_fee_usdt, old.verified_at,
      old.recorded_at, old.provider_event_id)
  then
    raise exception 'payment financial fields are immutable'
      using errcode = 'check_violation';
  end if;

  if new.status is distinct from old.status
     and not (old.status = 'succeeded' and new.status = 'refunded') then
    raise exception 'invalid payment status transition % -> %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  if old.status = 'refunded'
     and (new.refunded_at is distinct from old.refunded_at
          or new.provider_refund_id is distinct from old.provider_refund_id) then
    raise exception 'refund details are immutable' using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

create trigger payments_guard
  before update on public.payments
  for each row execute function private.payment_guard();

-- 1f. fx_quotes: frozen. The only permitted change is user_id -> NULL (the
--     ON DELETE SET NULL of the foreign key to auth.users).
create or replace function private.fx_quote_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.purpose, new.rate_snapshot_id, new.currency, new.usdt_amount,
      new.local_amount_minor, new.units_per_usdt, new.is_live, new.expires_at,
      new.created_at)
     is distinct from
     (old.id, old.purpose, old.rate_snapshot_id, old.currency, old.usdt_amount,
      old.local_amount_minor, old.units_per_usdt, old.is_live, old.expires_at,
      old.created_at)
     or (new.user_id is distinct from old.user_id and new.user_id is not null)
  then
    raise exception 'fx quotes are frozen' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger fx_quotes_guard
  before update on public.fx_quotes
  for each row execute function private.fx_quote_guard();

-- 1g. Append-only / no-delete / no-truncate (all roles, incl. service_role,
--     which holds ALL privileges including TRUNCATE).
create trigger order_items_immutable
  before update or delete on public.order_items
  for each row execute function private.block_mutation();
create trigger order_items_no_truncate
  before truncate on public.order_items
  for each statement execute function private.block_mutation();

create trigger orders_no_delete
  before delete on public.orders
  for each row execute function private.block_mutation();
create trigger orders_no_truncate
  before truncate on public.orders
  for each statement execute function private.block_mutation();

create trigger payments_no_delete
  before delete on public.payments
  for each row execute function private.block_mutation();
create trigger payments_no_truncate
  before truncate on public.payments
  for each statement execute function private.block_mutation();

create trigger fx_quotes_no_delete
  before delete on public.fx_quotes
  for each row execute function private.block_mutation();
create trigger fx_quotes_no_truncate
  before truncate on public.fx_quotes
  for each statement execute function private.block_mutation();

create trigger rate_snapshots_immutable
  before update or delete on public.exchange_rate_snapshots
  for each row execute function private.block_mutation();
create trigger rate_snapshots_no_truncate
  before truncate on public.exchange_rate_snapshots
  for each statement execute function private.block_mutation();

create trigger withdrawals_no_delete
  before delete on public.withdrawal_requests
  for each row execute function private.block_mutation();
create trigger withdrawals_no_truncate
  before truncate on public.withdrawal_requests
  for each statement execute function private.block_mutation();


-- ---------------------------------------------------------------------------
-- 2. Internal helpers (not callable by clients)
-- ---------------------------------------------------------------------------

create or replace function private.order_summary(p_order_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
           'order_id',          o.id,
           'order_ref',         o.order_ref,
           'status',            o.status,
           'total_usdt',        o.total_usdt,
           'display_currency',  o.display_currency,
           'total_local_minor', o.total_local_minor,
           'quote_id',          o.quote_id,
           'quote_expires_at',  q.expires_at)
  from public.orders o
  left join public.fx_quotes q on q.id = o.quote_id
  where o.id = p_order_id;
$$;

create or replace function private.sha256_hex(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(p_text, 'UTF8')), 'hex');
$$;

-- Tron (TRC20) address: 34-char base58check. Decodes to 25 bytes: 0x41 prefix,
-- 20-byte hash, 4-byte checksum = first 4 bytes of sha256(sha256(first 21)).
create or replace function private.is_valid_tron_address(p_address text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  c_alphabet constant text := '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  v_n     numeric := 0;
  v_idx   integer;
  v_i     integer;
  v_bytes bytea;
begin
  if p_address is null or p_address !~ '^T[1-9A-HJ-NP-Za-km-z]{33}$' then
    return false;
  end if;

  for v_i in 1 .. 34 loop
    v_idx := position(substr(p_address, v_i, 1) in c_alphabet);
    if v_idx = 0 then
      return false;
    end if;
    v_n := v_n * 58 + (v_idx - 1);
  end loop;

  v_bytes := decode(repeat('00', 25), 'hex');
  for v_i in reverse 25 .. 1 loop
    v_bytes := set_byte(v_bytes, v_i - 1, mod(v_n, 256)::integer);
    v_n := div(v_n, 256);
  end loop;

  if v_n <> 0 or get_byte(v_bytes, 0) <> 65 then
    return false;
  end if;

  return substring(sha256(sha256(substring(v_bytes from 1 for 21))) from 1 for 4)
       = substring(v_bytes from 22 for 4);
end;
$$;

-- USDT destination validation per network.
--   TRC20        : full base58check checksum verified here.
--   BEP20/ERC20  : format only (0x + 40 hex, not the zero address). The EIP-55
--                  mixed-case checksum needs Keccak-256, which plain PostgreSQL
--                  does not provide, so it is NOT verified in the database.
--                  The server-side caller MUST verify EIP-55 before calling.
create or replace function private.is_valid_usdt_address(p_network text, p_address text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    case p_network
      when 'TRC20' then private.is_valid_tron_address(p_address)
      when 'BEP20' then p_address ~ '^0x[0-9a-fA-F]{40}$' and p_address !~ '^0x0{40}$'
      when 'ERC20' then p_address ~ '^0x[0-9a-fA-F]{40}$' and p_address !~ '^0x0{40}$'
      else false
    end, false);
$$;

create or replace function private.record_payment_exception(
  p_event_id   bigint,
  p_order_id   uuid,
  p_payment_id uuid,
  p_reason     text,
  p_detail     text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.payment_exceptions
    (provider_event_id, order_id, payment_id, reason, detail)
  values
    (p_event_id, p_order_id, p_payment_id, p_reason, left(p_detail, 500))
  returning id into v_id;
  return v_id;
end;
$$;

-- Cancels one pending_payment order and returns its reserved stock. The caller
-- is responsible for authorisation. Locks: order first, then products in id
-- order (place_order only locks products, so there is no lock cycle).
create or replace function private.cancel_pending_order(p_order_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_o public.orders%rowtype;
begin
  select * into v_o from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'no_data_found';
  end if;
  if v_o.status <> 'pending_payment' then
    raise exception 'only an order awaiting payment can be cancelled (status %)', v_o.status
      using errcode = 'check_violation';
  end if;

  perform 1 from public.products p
   where p.id in (select oi.product_id from public.order_items oi where oi.order_id = v_o.id)
   order by p.id
     for update of p;

  update public.products p
     set stock = p.stock + oi.quantity
    from public.order_items oi
   where oi.order_id = v_o.id and p.id = oi.product_id;

  update public.orders set status = 'cancelled' where id = v_o.id;
end;
$$;

revoke execute on function private.order_summary(uuid)                  from public, anon, authenticated;
revoke execute on function private.sha256_hex(text)                     from public, anon, authenticated;
revoke execute on function private.is_valid_tron_address(text)          from public, anon, authenticated;
revoke execute on function private.is_valid_usdt_address(text, text)    from public, anon, authenticated;
revoke execute on function private.record_payment_exception(bigint, uuid, uuid, text, text)
  from public, anon, authenticated;
revoke execute on function private.cancel_pending_order(uuid)           from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 3. place_order(p_items, p_display_currency, p_idempotency_key)
--    Caller: authenticated buyer.
--    p_items: [{"product_id": uuid, "quantity": 1..99, "seller_id": uuid?}, ...]
--    Seller, price, stock, approval and rate all come from the database. A
--    client-supplied seller_id is only CHECKED against the product's seller.
--    Idempotency: the same key + same request returns the stored order; the
--    same key with a DIFFERENT request is rejected.
-- ---------------------------------------------------------------------------
create or replace function public.place_order(
  p_items            jsonb,
  p_display_currency text,
  p_idempotency_key  text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buyer    uuid := auth.uid();
  v_ccy      text := upper(btrim(p_display_currency));
  v_digits   smallint;
  v_settings public.platform_settings%rowtype;
  v_snap     public.exchange_rate_snapshots%rowtype;
  v_total    numeric(20,6);
  v_local    bigint;
  v_count    integer;
  v_quote_id uuid;
  v_order_id uuid;
  v_existing uuid;
  v_old_hash text;
  v_hash     text;
begin
  if v_buyer is null then
    raise exception 'authentication required' using errcode = 'insufficient_privilege';
  end if;

  if not exists (select 1 from public.profiles pr
                  where pr.id = v_buyer and pr.account_status = 'active') then
    raise exception 'account is not active' using errcode = 'insufficient_privilege';
  end if;

  -- Shape validation (nested ifs: SQL does not guarantee OR short-circuiting).
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'items must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'an order needs between 1 and 50 items' using errcode = 'invalid_parameter_value';
  end if;
  select count(*) into v_count from jsonb_array_elements(p_items) e
   where jsonb_typeof(e) <> 'object';
  if v_count > 0 then
    raise exception 'every item must be an object' using errcode = 'invalid_parameter_value';
  end if;

  select count(*) into v_count
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, seller_id uuid)
   where x.product_id is null;
  if v_count > 0 then
    raise exception 'every item needs a product_id' using errcode = 'invalid_parameter_value';
  end if;

  select count(*) - count(distinct x.product_id) into v_count
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, seller_id uuid);
  if v_count <> 0 then
    raise exception 'duplicate product in order' using errcode = 'invalid_parameter_value';
  end if;

  -- Request fingerprint: currency + items sorted by product (order-independent).
  select private.sha256_hex(jsonb_build_object(
           'ccy', v_ccy,
           'items', (select jsonb_agg(jsonb_build_object(
                              'p', x.product_id, 'q', x.quantity, 's', x.seller_id)
                            order by x.product_id)
                       from jsonb_to_recordset(p_items)
                            as x(product_id uuid, quantity integer, seller_id uuid)))::text)
    into v_hash;

  -- Idempotency: serialise same-key requests, then replay only an IDENTICAL request.
  if p_idempotency_key is not null then
    if char_length(btrim(p_idempotency_key)) not between 8 and 100 then
      raise exception 'idempotency key must be 8-100 characters'
        using errcode = 'invalid_parameter_value';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(v_buyer::text || ':' || p_idempotency_key, 0));
    select o.id, o.request_hash into v_existing, v_old_hash from public.orders o
     where o.buyer_id = v_buyer and o.idempotency_key = p_idempotency_key;
    if found then
      if v_old_hash is distinct from v_hash then
        raise exception 'idempotency key was already used with a different request'
          using errcode = 'unique_violation';
      end if;
      return private.order_summary(v_existing);
    end if;
  end if;

  select c.minor_digits into v_digits from public.currencies c where c.code = v_ccy;
  if not found then
    raise exception 'unsupported display currency' using errcode = 'invalid_parameter_value';
  end if;

  -- Lock products in a fixed order (no deadlocks), then validate the locked rows.
  perform 1
    from public.products p
   where p.id in (select x.product_id
                    from jsonb_to_recordset(p_items)
                         as x(product_id uuid, quantity integer, seller_id uuid))
   order by p.id
     for update of p;

  select count(*) into v_count
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, seller_id uuid)
    left join public.products p on p.id = x.product_id
    left join public.sellers  s on s.id = p.seller_id
   where x.quantity is null or x.quantity < 1 or x.quantity > 99
      or p.id is null
      or p.status <> 'approved'
      or s.account_status is distinct from 'active'
      or s.user_id = v_buyer
      or p.stock < x.quantity
      or (x.seller_id is not null and x.seller_id <> p.seller_id);
  if v_count > 0 then
    raise exception 'one or more items are invalid, unavailable or out of stock'
      using errcode = 'check_violation';
  end if;

  select sum(p.base_price_usdt * x.quantity) into v_total
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, seller_id uuid)
    join public.products p on p.id = x.product_id;
  if v_total is null or v_total <= 0 then
    raise exception 'order total is invalid' using errcode = 'check_violation';
  end if;

  select * into v_settings from public.platform_settings where id = 1;

  select * into v_snap
    from public.exchange_rate_snapshots s
   where s.quote_currency = v_ccy
     and s.valid_until > now()
     and s.fetched_at <= now()
     and (s.is_live or v_settings.allow_demo_rates)
   order by s.fetched_at desc
   limit 1;
  if not found then
    raise exception 'no valid exchange rate available for %', v_ccy
      using errcode = 'check_violation';
  end if;

  v_local := ceil(v_total * v_snap.units_per_usdt * power(10::numeric, v_digits))::bigint;
  if v_local <= 0 then
    raise exception 'converted amount is invalid' using errcode = 'check_violation';
  end if;

  insert into public.fx_quotes
    (user_id, purpose, rate_snapshot_id, currency, usdt_amount,
     local_amount_minor, units_per_usdt, is_live, expires_at)
  values
    (v_buyer, 'checkout', v_snap.id, v_ccy, v_total,
     v_local, v_snap.units_per_usdt, v_snap.is_live,
     least(now() + interval '15 minutes', v_snap.valid_until))
  returning id into v_quote_id;

  insert into public.orders
    (buyer_id, display_currency, quote_id, total_usdt, total_local_minor,
     idempotency_key, request_hash)
  values
    (v_buyer, v_ccy, v_quote_id, v_total, v_local, p_idempotency_key, v_hash)
  returning id into v_order_id;

  insert into public.order_items
    (order_id, product_id, seller_id, product_name, unit_price_usdt, quantity, line_total_usdt)
  select v_order_id, p.id, p.seller_id, p.name, p.base_price_usdt, x.quantity,
         p.base_price_usdt * x.quantity
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, seller_id uuid)
    join public.products p on p.id = x.product_id;

  update public.products p
     set stock = p.stock - x.quantity
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, seller_id uuid)
   where p.id = x.product_id;

  return private.order_summary(v_order_id);
end;
$$;


-- ---------------------------------------------------------------------------
-- 4. apply_payment(p_provider, p_provider_event_id)
--    Caller: server only (service_role). No amounts are accepted from the
--    caller: everything comes from the stored, signature-verified provider
--    event, the order and its frozen quote.
--    Returns jsonb:
--      {"result":"applied",   "payment_id":...}        normal success
--      {"result":"replayed",  "payment_id":...}        already processed
--      {"result":"exception", "reason":..., "exception_id":..., "payment_id":...|null}
--         the money arrived but could not be applied; a row exists in
--         payment_exceptions for finance. The webhook should still be
--         acknowledged: raising here would roll the exception row back.
--    Structural problems (unknown/unsigned/wrong-type event, incomplete payload)
--    still RAISE, because nothing about the payment can be trusted.
-- ---------------------------------------------------------------------------
create or replace function public.apply_payment(
  p_provider          text,
  p_provider_event_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ev       public.payment_provider_events%rowtype;
  v_order    public.orders%rowtype;
  v_quote    public.fx_quotes%rowtype;
  v_exist    public.payments%rowtype;
  v_exc      public.payment_exceptions%rowtype;
  v_settings public.platform_settings%rowtype;
  v_source   text;
  v_digits   smallint;
  v_pay_id   uuid;
  v_exc_id   uuid;
  v_order_id uuid;
  v_pp_id    text;
  v_amount   bigint;
  v_ccy      text;
  v_fee_min  bigint;
  v_fee_usdt numeric(20,6);
  v_pay_usdt numeric(20,6);
  v_items    numeric;
  v_lines    integer;
  v_alloc    numeric := 0;
  v_hold_to  timestamptz;
  v_mfee     numeric(20,6);
  v_fxc      numeric(20,6);
  v_pfee     numeric(20,6);
  v_reason   text;
  v_can_rec  boolean := false;
  r          record;
begin
  if private.audit_actor_role() in ('anon', 'authenticated') then
    raise exception 'apply_payment is server-only' using errcode = 'insufficient_privilege';
  end if;

  -- 1. The provider event must already be stored by the verified webhook path.
  select * into v_ev
    from public.payment_provider_events e
   where e.provider = p_provider and e.provider_event_id = p_provider_event_id;
  if not found then
    raise exception 'provider event not found' using errcode = 'no_data_found';
  end if;
  if v_ev.signature_valid is not true then
    raise exception 'provider event signature was not verified' using errcode = 'check_violation';
  end if;
  if v_ev.event_type <> 'payment.succeeded'
     or (v_ev.redacted_payload ->> 'status') is distinct from 'succeeded' then
    raise exception 'provider event is not a successful payment' using errcode = 'check_violation';
  end if;

  v_order_id := (v_ev.redacted_payload ->> 'order_id')::uuid;
  v_pp_id    := v_ev.redacted_payload ->> 'provider_payment_id';
  v_amount   := (v_ev.redacted_payload ->> 'amount_minor')::bigint;
  v_ccy      := upper(v_ev.redacted_payload ->> 'currency');
  v_fee_min  := coalesce((v_ev.redacted_payload ->> 'provider_fee_minor')::bigint, 0);

  if v_order_id is null or v_pp_id is null or char_length(v_pp_id) = 0
     or v_amount is null or v_ccy is null or v_fee_min < 0 then
    raise exception 'provider event payload is incomplete' using errcode = 'check_violation';
  end if;

  -- Serialise every call for this event, then handle a replay of an event that
  -- already produced an exception.
  perform pg_advisory_xact_lock(hashtextextended('payevt:' || p_provider || ':' || p_provider_event_id, 0));

  select * into v_exc from public.payment_exceptions x where x.provider_event_id = v_ev.id;
  if found then
    return jsonb_build_object('result', 'exception', 'reason', v_exc.reason,
                              'exception_id', v_exc.id, 'payment_id', v_exc.payment_id);
  end if;

  -- 2. Lock the order, THEN look for an existing payment.
  select * into v_order from public.orders o where o.id = v_order_id for update;
  if not found then
    v_exc_id := private.record_payment_exception(v_ev.id, null, null,
                  'order_not_payable', 'order ' || v_order_id::text || ' does not exist');
    return jsonb_build_object('result', 'exception', 'reason', 'order_not_payable',
                              'exception_id', v_exc_id, 'payment_id', null);
  end if;

  select * into v_exist from public.payments p
   where p.provider = p_provider and p.provider_payment_id = v_pp_id;
  if found then
    if v_exist.order_id <> v_order_id then
      v_exc_id := private.record_payment_exception(v_ev.id, v_order_id, null,
                    'payment_id_conflict', 'provider payment id already belongs to another order');
      return jsonb_build_object('result', 'exception', 'reason', 'payment_id_conflict',
                                'exception_id', v_exc_id, 'payment_id', null);
    end if;
    return jsonb_build_object('result', 'replayed', 'payment_id', v_exist.id);
  end if;

  -- 3. Gather the frozen quote, currency digits and settings.
  select * into v_quote from public.fx_quotes q where q.id = v_order.quote_id;
  select c.minor_digits into v_digits from public.currencies c where c.code = v_ccy;
  select * into v_settings from public.platform_settings where id = 1;

  if v_quote.id is not null and v_digits is not null
     and v_ccy = v_order.display_currency and v_amount > 0 then
    v_pay_usdt := round(v_amount::numeric / power(10::numeric, v_digits) / v_quote.units_per_usdt, 6);
    v_fee_usdt := round(v_fee_min::numeric / power(10::numeric, v_digits) / v_quote.units_per_usdt, 6);
    v_can_rec  := v_pay_usdt > 0;
    select s.source into v_source
      from public.exchange_rate_snapshots s where s.id = v_quote.rate_snapshot_id;
  end if;

  -- 4. Order is not awaiting payment: late or duplicate payment.
  if v_order.status <> 'pending_payment' then
    v_reason := case when v_order.status = 'cancelled' then 'order_cancelled'
                     else 'duplicate_payment' end;
    if v_can_rec then
      insert into public.payments
        (order_id, quote_id, provider, provider_payment_id, status, currency,
         amount_local_minor, amount_usdt, verified_rate_units_per_usdt, rate_source,
         rate_is_live, provider_fee_local_minor, provider_fee_usdt, verified_at,
         provider_event_id)
      values
        (v_order.id, v_quote.id, p_provider, v_pp_id, 'succeeded', v_ccy,
         v_amount, v_pay_usdt, v_quote.units_per_usdt, coalesce(v_source, 'unknown'),
         v_quote.is_live, v_fee_min, v_fee_usdt, v_ev.received_at, v_ev.id)
      returning id into v_pay_id;
    end if;
    v_exc_id := private.record_payment_exception(v_ev.id, v_order.id, v_pay_id,
                  v_reason, 'order status was ' || v_order.status);
    return jsonb_build_object('result', 'exception', 'reason', v_reason,
                              'exception_id', v_exc_id, 'payment_id', v_pay_id);
  end if;

  -- 5. Pending order: verify against the frozen order and quote. Any failure is
  --    recorded as an exception (no seller credit), never silently dropped.
  if v_quote.id is null
     or v_quote.purpose <> 'checkout'
     or v_quote.user_id is distinct from v_order.buyer_id
     or v_quote.currency <> v_order.display_currency
     or v_quote.usdt_amount <> v_order.total_usdt
     or v_quote.local_amount_minor <> v_order.total_local_minor then
    v_exc_id := private.record_payment_exception(v_ev.id, v_order.id, null,
                  'quote_inconsistent', 'order quote is missing or inconsistent');
    return jsonb_build_object('result', 'exception', 'reason', 'quote_inconsistent',
                              'exception_id', v_exc_id, 'payment_id', null);
  end if;

  if not v_can_rec or v_amount <> v_order.total_local_minor then
    v_exc_id := private.record_payment_exception(v_ev.id, v_order.id, null,
                  'amount_or_currency_mismatch',
                  'paid ' || v_amount::text || ' ' || v_ccy || ', expected '
                  || v_order.total_local_minor::text || ' ' || v_order.display_currency);
    return jsonb_build_object('result', 'exception', 'reason', 'amount_or_currency_mismatch',
                              'exception_id', v_exc_id, 'payment_id', null);
  end if;

  if v_quote.is_live is not true and v_settings.allow_demo_rates is not true then
    v_exc_id := private.record_payment_exception(v_ev.id, v_order.id, null,
                  'demo_rate_blocked', 'demo rates are not allowed');
    return jsonb_build_object('result', 'exception', 'reason', 'demo_rate_blocked',
                              'exception_id', v_exc_id, 'payment_id', null);
  end if;

  select coalesce(sum(oi.line_total_usdt), 0), count(*) into v_items, v_lines
    from public.order_items oi where oi.order_id = v_order.id;
  if v_lines = 0 or v_items <> v_order.total_usdt or v_fee_usdt >= v_order.total_usdt then
    v_exc_id := private.record_payment_exception(v_ev.id, v_order.id, null,
                  'order_not_payable', 'order lines or provider fee are inconsistent');
    return jsonb_build_object('result', 'exception', 'reason', 'order_not_payable',
                              'exception_id', v_exc_id, 'payment_id', null);
  end if;

  -- 6. Payment row (UNIQUE (provider, provider_payment_id) is the backstop).
  insert into public.payments
    (order_id, quote_id, provider, provider_payment_id, status, currency,
     amount_local_minor, amount_usdt, verified_rate_units_per_usdt, rate_source,
     rate_is_live, provider_fee_local_minor, provider_fee_usdt, verified_at,
     provider_event_id)
  values
    (v_order.id, v_quote.id, p_provider, v_pp_id, 'succeeded', v_ccy,
     v_amount, v_order.total_usdt, v_quote.units_per_usdt, coalesce(v_source, 'unknown'),
     v_quote.is_live, v_fee_min, v_fee_usdt, v_ev.received_at, v_ev.id)
  returning id into v_pay_id;

  update public.orders set status = 'paid', paid_at = now() where id = v_order.id;

  -- 7. Seller ledger, one set of rows per order line. entry_key is UNIQUE.
  v_hold_to := now() + make_interval(days => v_settings.seller_hold_days);

  for r in
    select oi.id, oi.seller_id, oi.line_total_usdt,
           row_number() over (order by oi.id) as rn
      from public.order_items oi
     where oi.order_id = v_order.id
     order by oi.id
  loop
    v_mfee := round(r.line_total_usdt * v_settings.marketplace_fee_pct / 100, 6);

    if v_ccy <> 'USD' then
      v_fxc := round(r.line_total_usdt * v_settings.fx_fee_pct / 100, 6);
    else
      v_fxc := 0;
    end if;

    -- Pro-rata provider fee: lines round DOWN, the last line takes the remainder.
    if r.rn = v_lines then
      v_pfee := v_fee_usdt - v_alloc;
    else
      v_pfee := trunc(v_fee_usdt * r.line_total_usdt / v_order.total_usdt, 6);
      v_alloc := v_alloc + v_pfee;
    end if;

    if r.line_total_usdt - v_mfee - v_fxc - v_pfee < 0 then
      raise exception 'fees exceed the order line total' using errcode = 'check_violation';
    end if;

    insert into public.ledger_entries
      (entry_key, seller_id, entry_type, amount_usdt, order_id, order_line_id,
       payment_id, available_at, source, actor_id)
    values
      ('pay:' || v_pay_id::text || ':' || r.id::text || ':gross', r.seller_id,
       'sale_gross', r.line_total_usdt, v_order.id, r.id, v_pay_id, v_hold_to,
       'payment_verified', null);

    if v_mfee > 0 then
      insert into public.ledger_entries
        (entry_key, seller_id, entry_type, amount_usdt, order_id, order_line_id,
         payment_id, available_at, source, actor_id)
      values
        ('pay:' || v_pay_id::text || ':' || r.id::text || ':mfee', r.seller_id,
         'marketplace_fee', -v_mfee, v_order.id, r.id, v_pay_id, v_hold_to,
         'payment_verified', null);
    end if;

    if v_fxc > 0 then
      insert into public.ledger_entries
        (entry_key, seller_id, entry_type, amount_usdt, order_id, order_line_id,
         payment_id, available_at, source, actor_id)
      values
        ('pay:' || v_pay_id::text || ':' || r.id::text || ':fx', r.seller_id,
         'fx_cost', -v_fxc, v_order.id, r.id, v_pay_id, v_hold_to,
         'payment_verified', null);
    end if;

    if v_pfee > 0 then
      insert into public.ledger_entries
        (entry_key, seller_id, entry_type, amount_usdt, order_id, order_line_id,
         payment_id, available_at, source, actor_id)
      values
        ('pay:' || v_pay_id::text || ':' || r.id::text || ':pfee', r.seller_id,
         'payment_fee', -v_pfee, v_order.id, r.id, v_pay_id, v_hold_to,
         'payment_verified', null);
    end if;
  end loop;

  return jsonb_build_object('result', 'applied', 'payment_id', v_pay_id);
end;
$$;


-- ---------------------------------------------------------------------------
-- 5. apply_refund(p_provider, p_provider_event_id)   (NEW in v2)
--    Caller: server only. Applies a provider-CONFIRMED full refund from a
--    stored, signature-verified 'payment.refunded' event. Idempotent.
--    Partial refunds are rejected (not supported). See header for the ledger
--    rule (reverses each line's whole net credit) and the no-restock rule.
-- ---------------------------------------------------------------------------
create or replace function public.apply_refund(
  p_provider          text,
  p_provider_event_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ev        public.payment_provider_events%rowtype;
  v_pay       public.payments%rowtype;
  v_order     public.orders%rowtype;
  v_pp_id     text;
  v_amount    bigint;
  v_ccy       text;
  v_refund_id text;
  r           record;
begin
  if private.audit_actor_role() in ('anon', 'authenticated') then
    raise exception 'apply_refund is server-only' using errcode = 'insufficient_privilege';
  end if;

  select * into v_ev
    from public.payment_provider_events e
   where e.provider = p_provider and e.provider_event_id = p_provider_event_id;
  if not found then
    raise exception 'provider event not found' using errcode = 'no_data_found';
  end if;
  if v_ev.signature_valid is not true then
    raise exception 'provider event signature was not verified' using errcode = 'check_violation';
  end if;
  if v_ev.event_type <> 'payment.refunded'
     or (v_ev.redacted_payload ->> 'status') is distinct from 'refunded' then
    raise exception 'provider event is not a refund' using errcode = 'check_violation';
  end if;

  v_pp_id     := v_ev.redacted_payload ->> 'provider_payment_id';
  v_amount    := (v_ev.redacted_payload ->> 'amount_minor')::bigint;
  v_ccy       := upper(v_ev.redacted_payload ->> 'currency');
  v_refund_id := v_ev.redacted_payload ->> 'provider_refund_id';

  if v_pp_id is null or v_amount is null or v_ccy is null
     or v_refund_id is null or char_length(v_refund_id) = 0 then
    raise exception 'refund event payload is incomplete' using errcode = 'check_violation';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('refund:' || p_provider || ':' || v_pp_id, 0));

  select * into v_pay from public.payments p
   where p.provider = p_provider and p.provider_payment_id = v_pp_id;
  if not found then
    raise exception 'payment not found (retry after the payment event has been applied)'
      using errcode = 'no_data_found';
  end if;

  -- Lock order FIRST (same order as apply_payment), then the payment.
  select * into v_order from public.orders o where o.id = v_pay.order_id for update;
  select * into v_pay from public.payments p where p.id = v_pay.id for update;

  if v_pay.status = 'refunded' then
    return jsonb_build_object('result', 'replayed', 'payment_id', v_pay.id);
  end if;

  if v_amount <> v_pay.amount_local_minor or v_ccy <> v_pay.currency then
    raise exception 'partial or mismatched refunds are not supported'
      using errcode = 'feature_not_supported';
  end if;

  update public.payments
     set status = 'refunded', refunded_at = now(), provider_refund_id = v_refund_id
   where id = v_pay.id;

  -- Reverse each line's net credit (only lines that were actually credited).
  for r in
    select l.order_line_id, l.seller_id, sum(l.amount_usdt) as net
      from public.ledger_entries l
     where l.payment_id = v_pay.id and l.order_line_id is not null
     group by l.order_line_id, l.seller_id
     order by l.order_line_id
  loop
    if r.net > 0 then
      insert into public.ledger_entries
        (entry_key, seller_id, entry_type, amount_usdt, order_id, order_line_id,
         payment_id, available_at, source, actor_id)
      values
        ('refund:' || v_pay.id::text || ':' || r.order_line_id::text, r.seller_id,
         'refund_reversal', -r.net, v_pay.order_id, r.order_line_id, v_pay.id, now(),
         'payment_verified', null);
    end if;
  end loop;

  if v_order.status in ('paid', 'fulfilled') then
    update public.orders set status = 'refunded' where id = v_order.id;
  end if;

  update public.payment_exceptions
     set status = 'refunded', resolved_at = now(),
         resolution_note = 'provider refund confirmed'
   where payment_id = v_pay.id and status = 'open';

  return jsonb_build_object('result', 'refunded', 'payment_id', v_pay.id);
end;
$$;


-- ---------------------------------------------------------------------------
-- 6. resolve_payment_exception(p_id, p_status, p_note)   (NEW in v2)
--    Caller: authenticated finance_reviewer. Closes an exception that was
--    handled outside the database (for example a manual provider refund of a
--    payment that has no payments row).
-- ---------------------------------------------------------------------------
create or replace function public.resolve_payment_exception(
  p_id     uuid,
  p_status text,
  p_note   text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(btrim(p_note), '');
begin
  if auth.uid() is null or not private.has_role('finance_reviewer') then
    raise exception 'finance reviewer role required' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('refunded', 'dismissed') then
    raise exception 'status must be refunded or dismissed' using errcode = 'invalid_parameter_value';
  end if;
  if v_note is null or char_length(v_note) > 500 then
    raise exception 'a resolution note (max 500 chars) is required'
      using errcode = 'invalid_parameter_value';
  end if;

  update public.payment_exceptions
     set status = p_status, resolved_at = now(), resolved_by = auth.uid(),
         resolution_note = v_note
   where id = p_id and status = 'open';
  if not found then
    raise exception 'exception not found or already resolved' using errcode = 'no_data_found';
  end if;
end;
$$;


-- ---------------------------------------------------------------------------
-- 7. request_withdrawal(...)
--    Caller: authenticated seller. Locks the seller row (NO KEY UPDATE) so two
--    requests can never spend the same balance; checks balance; creates the
--    request and the hold ledger row in one transaction. The status_history
--    row is written by the trigger.
--    'usdt' : p_network + p_destination_address required; account/quote null.
--    'local': p_payout_account_id + p_quote_id required; network/address null.
--      Quote must satisfy ALL of: user = caller, purpose 'withdrawal',
--      currency = payout method currency, not expired, not used before, live
--      rate (unless demo rates allowed), usdt_amount = net_usdt exactly.
--    Idempotency: same key + same request returns the stored withdrawal; same
--    key with a different request is rejected.
-- ---------------------------------------------------------------------------
create or replace function public.request_withdrawal(
  p_method              text,
  p_amount_usdt         numeric,
  p_network             text    default null,
  p_destination_address text    default null,
  p_payout_account_id   uuid    default null,
  p_quote_id            uuid    default null,
  p_idempotency_key     text    default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_seller   public.sellers%rowtype;
  v_settings public.platform_settings%rowtype;
  v_acct     public.seller_payout_accounts%rowtype;
  v_pm       public.payout_methods%rowtype;
  v_quote    public.fx_quotes%rowtype;
  v_netfee   public.withdrawal_network_fees%rowtype;
  v_fee      numeric(20,6) := 0;
  v_net      numeric(20,6);
  v_avail    numeric;
  v_id       uuid;
  v_existing uuid;
  v_old_hash text;
  v_hash     text;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = 'insufficient_privilege';
  end if;

  if not exists (select 1 from public.profiles pr
                  where pr.id = v_uid and pr.account_status = 'active') then
    raise exception 'account is not active' using errcode = 'insufficient_privilege';
  end if;

  if p_amount_usdt is null or p_amount_usdt <= 0 or p_amount_usdt <> round(p_amount_usdt, 6) then
    raise exception 'amount must be positive with at most 6 decimals'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_method not in ('usdt', 'local') then
    raise exception 'method must be usdt or local' using errcode = 'invalid_parameter_value';
  end if;

  -- Seller ownership + serialisation point for all of this seller's withdrawals.
  select * into v_seller from public.sellers s where s.user_id = v_uid for no key update;
  if not found then
    raise exception 'caller is not a seller' using errcode = 'insufficient_privilege';
  end if;
  if v_seller.account_status <> 'active' then
    raise exception 'seller account is not active' using errcode = 'insufficient_privilege';
  end if;

  -- Idempotent replay (race-free: the seller row lock is held), request matched.
  if p_idempotency_key is not null then
    if char_length(btrim(p_idempotency_key)) not between 8 and 100 then
      raise exception 'idempotency key must be 8-100 characters'
        using errcode = 'invalid_parameter_value';
    end if;
    v_hash := private.sha256_hex(jsonb_build_object(
                'm', p_method, 'a', round(p_amount_usdt, 6)::text,
                'n', p_network, 'd', p_destination_address,
                'pa', p_payout_account_id, 'q', p_quote_id)::text);
    select w.id, w.request_hash into v_existing, v_old_hash
      from public.withdrawal_requests w
     where w.seller_id = v_seller.id and w.idempotency_key = p_idempotency_key;
    if found then
      if v_old_hash is distinct from v_hash then
        raise exception 'idempotency key was already used with a different request'
          using errcode = 'unique_violation';
      end if;
      return v_existing;
    end if;
  end if;

  select * into v_settings from public.platform_settings where id = 1;

  if p_amount_usdt < v_settings.min_withdrawal_usdt then
    raise exception 'amount is below the minimum withdrawal' using errcode = 'check_violation';
  end if;

  -- Balance check under the seller lock. Pending withdrawals are already
  -- subtracted (their hold rows are in the ledger), so this blocks doubles.
  v_avail := private.available_balance(v_seller.id);
  if v_avail < p_amount_usdt then
    raise exception 'insufficient available balance' using errcode = 'check_violation';
  end if;

  if p_method = 'usdt' then
    if p_network is null or p_destination_address is null
       or p_payout_account_id is not null or p_quote_id is not null then
      raise exception 'usdt withdrawals need network and address only'
        using errcode = 'invalid_parameter_value';
    end if;

    select * into v_netfee from public.withdrawal_network_fees f
     where f.network = p_network and f.is_enabled for share;
    if not found then
      raise exception 'network is not available' using errcode = 'check_violation';
    end if;

    if not private.is_valid_usdt_address(p_network, p_destination_address) then
      raise exception 'destination address is invalid for %', p_network
        using errcode = 'invalid_parameter_value';
    end if;

    v_net := p_amount_usdt - v_netfee.fee_usdt;
    if v_net <= 0 then
      raise exception 'amount does not cover the network fee' using errcode = 'check_violation';
    end if;

    insert into public.withdrawal_requests
      (seller_id, method, amount_usdt, fee_usdt, net_usdt, network,
       destination_address, network_fee_usdt, idempotency_key, request_hash)
    values
      (v_seller.id, 'usdt', p_amount_usdt, 0, v_net, p_network,
       p_destination_address, v_netfee.fee_usdt, p_idempotency_key, v_hash)
    returning id into v_id;

  else  -- 'local'
    if p_payout_account_id is null or p_quote_id is null
       or p_network is not null or p_destination_address is not null then
      raise exception 'local withdrawals need a payout account and quote only'
        using errcode = 'invalid_parameter_value';
    end if;

    -- Same message whether the account does not exist or belongs to someone else.
    select * into v_acct from public.seller_payout_accounts a
     where a.id = p_payout_account_id and a.seller_id = v_seller.id for share;
    if not found then
      raise exception 'payout account not found' using errcode = 'no_data_found';
    end if;
    if v_acct.is_verified is not true then
      raise exception 'payout account is not verified' using errcode = 'check_violation';
    end if;

    select * into v_pm from public.payout_methods m
     where m.id = v_acct.payout_method_id for share;
    if not found or v_pm.is_connected is not true then
      raise exception 'payout provider is not connected' using errcode = 'check_violation';
    end if;
    if v_pm.country_code <> v_seller.country_code then
      raise exception 'payout method country does not match seller country'
        using errcode = 'check_violation';
    end if;

    v_fee := round(p_amount_usdt * (v_pm.fee_pct + v_settings.payout_spread_pct) / 100, 6);
    v_net := p_amount_usdt - v_fee;
    if v_net <= 0 then
      raise exception 'amount does not cover the withdrawal fee' using errcode = 'check_violation';
    end if;

    select * into v_quote from public.fx_quotes q where q.id = p_quote_id for update;
    if not found
       or v_quote.user_id is distinct from v_uid
       or v_quote.purpose <> 'withdrawal'
       or v_quote.currency <> v_pm.currency
       or v_quote.expires_at <= now()
       or (v_quote.is_live is not true and v_settings.allow_demo_rates is not true)
       or v_quote.usdt_amount <> v_net then
      raise exception 'quote is invalid, expired or does not match this withdrawal'
        using errcode = 'check_violation';
    end if;
    if exists (select 1 from public.withdrawal_requests w where w.quote_id = v_quote.id) then
      raise exception 'quote has already been used' using errcode = 'check_violation';
    end if;

    insert into public.withdrawal_requests
      (seller_id, method, amount_usdt, fee_usdt, net_usdt, payout_account_id,
       currency, quote_id, local_amount_minor, idempotency_key, request_hash)
    values
      (v_seller.id, 'local', p_amount_usdt, v_fee, v_net, v_acct.id,
       v_pm.currency, v_quote.id, v_quote.local_amount_minor, p_idempotency_key, v_hash)
    returning id into v_id;
  end if;

  insert into public.ledger_entries
    (entry_key, seller_id, entry_type, amount_usdt, withdrawal_id,
     available_at, source, actor_id)
  values
    ('wd:' || v_id::text || ':hold', v_seller.id, 'withdrawal_hold', -p_amount_usdt,
     v_id, now(), 'withdrawal_request', v_uid);

  return v_id;
end;
$$;


-- ---------------------------------------------------------------------------
-- 8. review_withdrawal(...)   (added in v1; required to leave pending_review)
--    Caller: authenticated finance_reviewer (or super_admin), never the seller
--    themself. Decisions: approve | reject | complete.
-- ---------------------------------------------------------------------------
create or replace function public.review_withdrawal(
  p_withdrawal_id        uuid,
  p_decision             text,
  p_note                 text default null,
  p_completion_reference text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid         uuid := auth.uid();
  v_w           public.withdrawal_requests%rowtype;
  v_seller_user uuid;
  v_note        text := nullif(btrim(p_note), '');
  v_ref         text := nullif(btrim(p_completion_reference), '');
begin
  if v_uid is null or not private.has_role('finance_reviewer') then
    raise exception 'finance reviewer role required' using errcode = 'insufficient_privilege';
  end if;

  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'note is too long' using errcode = 'invalid_parameter_value';
  end if;

  select * into v_w from public.withdrawal_requests w where w.id = p_withdrawal_id for update;
  if not found then
    raise exception 'withdrawal not found' using errcode = 'no_data_found';
  end if;

  select s.user_id into v_seller_user from public.sellers s where s.id = v_w.seller_id;
  if v_seller_user = v_uid then
    raise exception 'reviewers cannot review their own withdrawals'
      using errcode = 'insufficient_privilege';
  end if;

  if p_decision = 'approve' then
    if v_w.status <> 'pending_review' then
      raise exception 'only a pending withdrawal can be approved' using errcode = 'check_violation';
    end if;
    update public.withdrawal_requests
       set status = 'approved', reviewed_by = v_uid, reviewed_at = now(), review_note = v_note
     where id = v_w.id;

  elsif p_decision = 'reject' then
    if v_w.status not in ('pending_review', 'approved') then
      raise exception 'this withdrawal can no longer be rejected' using errcode = 'check_violation';
    end if;
    if v_note is null then
      raise exception 'a rejection needs a note' using errcode = 'invalid_parameter_value';
    end if;

    -- Release the hold FIRST (the status guard requires this row to exist).
    insert into public.ledger_entries
      (entry_key, seller_id, entry_type, amount_usdt, withdrawal_id,
       available_at, source, actor_id)
    values
      ('wd:' || v_w.id::text || ':release', v_w.seller_id, 'withdrawal_release',
       v_w.amount_usdt, v_w.id, now(), 'withdrawal_review', v_uid);

    update public.withdrawal_requests
       set status = 'rejected', reviewed_by = v_uid, reviewed_at = now(), review_note = v_note
     where id = v_w.id;

  elsif p_decision = 'complete' then
    if v_w.status <> 'approved' then
      raise exception 'only an approved withdrawal can be completed' using errcode = 'check_violation';
    end if;
    if v_ref is null or char_length(v_ref) > 120 then
      raise exception 'a completion reference (max 120 chars) is required'
        using errcode = 'invalid_parameter_value';
    end if;
    update public.withdrawal_requests
       set status = 'completed', completion_reference = v_ref,
           review_note = coalesce(v_note, review_note)
     where id = v_w.id;

  else
    raise exception 'decision must be approve, reject or complete'
      using errcode = 'invalid_parameter_value';
  end if;
end;
$$;


-- ---------------------------------------------------------------------------
-- 9. Order cancellation and automatic expiry
-- ---------------------------------------------------------------------------

-- cancel_order: the buyer of a pending_payment order, or service_role.
create or replace function public.cancel_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buyer uuid;
  v_role  text := private.audit_actor_role();
begin
  select o.buyer_id into v_buyer from public.orders o where o.id = p_order_id;
  if not found then
    raise exception 'order not found' using errcode = 'no_data_found';
  end if;

  if v_role <> 'service_role' and (auth.uid() is null or v_buyer <> auth.uid()) then
    raise exception 'order not found' using errcode = 'no_data_found';
  end if;

  perform private.cancel_pending_order(p_order_id);
end;
$$;

-- set_unpaid_order_ttl: super_admin only. NULL disables automatic expiry.
create or replace function public.set_unpaid_order_ttl(p_minutes integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required' using errcode = 'insufficient_privilege';
  end if;

  update public.order_expiry_settings
     set unpaid_ttl_minutes = p_minutes, updated_at = now(), updated_by = auth.uid()
   where id = 1;
end;
$$;

-- expire_unpaid_orders: server only (service_role, or the pg_cron job running
-- as the owner). Cancels up to p_limit pending orders older than the TTL and
-- returns their stock. SKIP LOCKED: orders being paid or cancelled right now
-- are left for the next run. A payment that still arrives later is handled by
-- apply_payment as an 'order_cancelled' exception.
create or replace function public.expire_unpaid_orders(p_limit integer default 100)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ttl  integer;
  v_done integer := 0;
  r      record;
begin
  if private.audit_actor_role() in ('anon', 'authenticated') then
    raise exception 'expire_unpaid_orders is server-only' using errcode = 'insufficient_privilege';
  end if;

  select s.unpaid_ttl_minutes into v_ttl from public.order_expiry_settings s where s.id = 1;
  if v_ttl is null then
    return 0;  -- automatic expiry is disabled
  end if;

  for r in
    select o.id
      from public.orders o
     where o.status = 'pending_payment'
       and o.created_at < now() - make_interval(mins => v_ttl)
     order by o.created_at
     limit greatest(1, least(coalesce(p_limit, 100), 1000))
       for update skip locked
  loop
    begin
      perform private.cancel_pending_order(r.id);
      v_done := v_done + 1;
    exception when others then
      raise warning 'expire_unpaid_orders: order % skipped: %', r.id, sqlerrm;
    end;
  end loop;

  return v_done;
end;
$$;


-- ---------------------------------------------------------------------------
-- 10. seller_order_lines(p_limit, p_offset)
--     Caller: authenticated seller. ONLY this seller's own lines of paid /
--     fulfilled / refunded orders. No buyer id, name, country or order uuid.
-- ---------------------------------------------------------------------------
create or replace function public.seller_order_lines(
  p_limit  integer default 50,
  p_offset integer default 0
)
returns table (
  order_line_id   uuid,
  order_ref       text,
  order_status    text,
  ordered_at      timestamptz,
  paid_at         timestamptz,
  product_id      uuid,
  product_name    text,
  unit_price_usdt numeric,
  quantity        integer,
  line_total_usdt numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_seller uuid := private.my_seller_id();
begin
  if auth.uid() is null or v_seller is null then
    raise exception 'caller is not a seller' using errcode = 'insufficient_privilege';
  end if;

  return query
    select oi.id, o.order_ref, o.status, o.created_at, o.paid_at,
           oi.product_id, oi.product_name, oi.unit_price_usdt, oi.quantity,
           oi.line_total_usdt
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where oi.seller_id = v_seller
       and o.status in ('paid', 'fulfilled', 'refunded')
     order by o.created_at desc, oi.id
     limit  greatest(1, least(coalesce(p_limit, 50), 200))
     offset greatest(0, coalesce(p_offset, 0));
end;
$$;


-- ---------------------------------------------------------------------------
-- 11. Function privileges (least privilege)
--     Supabase default privileges grant EXECUTE on public-schema functions to
--     anon/authenticated, so revoke from them explicitly, then grant back.
-- ---------------------------------------------------------------------------
revoke execute on function public.place_order(jsonb, text, text)
  from public, anon, authenticated;
grant  execute on function public.place_order(jsonb, text, text) to authenticated;

revoke execute on function public.apply_payment(text, text)
  from public, anon, authenticated;
grant  execute on function public.apply_payment(text, text) to service_role;

revoke execute on function public.apply_refund(text, text)
  from public, anon, authenticated;
grant  execute on function public.apply_refund(text, text) to service_role;

revoke execute on function public.resolve_payment_exception(uuid, text, text)
  from public, anon, authenticated;
grant  execute on function public.resolve_payment_exception(uuid, text, text) to authenticated;

revoke execute on function public.request_withdrawal(text, numeric, text, text, uuid, uuid, text)
  from public, anon, authenticated;
grant  execute on function public.request_withdrawal(text, numeric, text, text, uuid, uuid, text)
  to authenticated;

revoke execute on function public.review_withdrawal(uuid, text, text, text)
  from public, anon, authenticated;
grant  execute on function public.review_withdrawal(uuid, text, text, text) to authenticated;

revoke execute on function public.cancel_order(uuid)
  from public, anon, authenticated;
grant  execute on function public.cancel_order(uuid) to authenticated, service_role;

revoke execute on function public.set_unpaid_order_ttl(integer)
  from public, anon, authenticated;
grant  execute on function public.set_unpaid_order_ttl(integer) to authenticated;

revoke execute on function public.expire_unpaid_orders(integer)
  from public, anon, authenticated;
grant  execute on function public.expire_unpaid_orders(integer) to service_role;

revoke execute on function public.seller_order_lines(integer, integer)
  from public, anon, authenticated;
grant  execute on function public.seller_order_lines(integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Automatic expiry job (only when the pg_cron extension is installed).
--     Runs every 5 minutes as the database owner. It does nothing until a
--     super_admin sets a TTL with public.set_unpaid_order_ttl().
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('wcofs_expire_unpaid_orders', '*/5 * * * *',
                          'select public.expire_unpaid_orders(200)');
  else
    raise notice 'pg_cron is not installed: schedule public.expire_unpaid_orders() from a server-side scheduler instead';
  end if;
end;
$$;

commit;

-- =============================================================================
-- READ-ONLY CHECKS TO RUN MANUALLY AFTER APPLYING (not executed by this file)
--
--   -- EXECUTE privileges on the public RPCs (expect exactly the grants above;
--   -- never anon):
--   select p.proname, r.rolname
--   from pg_proc p
--   join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
--   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
--   join pg_roles r on r.oid = a.grantee
--   where p.proname in ('place_order','apply_payment','apply_refund',
--                       'resolve_payment_exception','request_withdrawal',
--                       'review_withdrawal','cancel_order','set_unpaid_order_ttl',
--                       'expire_unpaid_orders','seller_order_lines')
--     and a.privilege_type = 'EXECUTE'
--   order by 1, 2;
--
--   -- SECURITY DEFINER + fixed search_path (expect proconfig = {search_path=""}):
--   select proname, prosecdef, proconfig from pg_proc
--   where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
--     and prosecdef order by 1;
--
--   -- Address validator smoke tests (pure SELECT). Expect: true, false, false:
--   select private.is_valid_usdt_address('TRC20', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'),
--          private.is_valid_usdt_address('TRC20', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u'),
--          private.is_valid_usdt_address('ERC20', '0x0000000000000000000000000000000000000000');
-- =============================================================================
