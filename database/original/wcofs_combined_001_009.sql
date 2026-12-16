-- =============================================================================
-- WORLD CLASS ONLINE FREE SHOP (WCOFS)
-- Combined migration: 001 through 009  (corrected v4)
-- Target: brand-new Supabase Free project (PostgreSQL 15+)
-- Run ONCE in Supabase SQL Editor on a project with NO existing WCOFS tables.
-- =============================================================================
-- NOT PRODUCTION-READY. This file sets up schema, RLS, grants, indexes,
-- triggers and helper functions for development and testing only.
-- NOT included or implied by this file:
--   * Real payment provider credentials or webhook handling.
--   * Supabase Vault integration (vault_secret_id column exists but is unused).
--   * Live FX rate feed (allow_demo_rates defaults to true; set false before launch).
--   * KYB/KYC provider calls (kyb_reference column exists but is unused).
--   * Business-logic RPCs (place_order, apply_payment, request_withdrawal) —
--     those are in migration 011 and MUST exist before clients can create orders
--     or withdrawals, because authenticated clients have no INSERT on those tables.
--   * Audit log, seed reference data, security self-check (migrations 010–013).
--   * An independent security audit.
-- =============================================================================

begin;

-- =============================================================================
-- 001 BASE HELPERS
-- =============================================================================

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- private.touch_updated_at()
-- Trigger function: sets updated_at = now() on every UPDATE.
-- ---------------------------------------------------------------------------
create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- private.block_mutation()
-- Trigger function: makes a table append-only by raising an error on
-- UPDATE, DELETE and TRUNCATE. Applies to ALL roles including service_role
-- (BYPASSRLS does not bypass trigger-raised exceptions).
-- ---------------------------------------------------------------------------
create or replace function private.block_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'table % is append-only: % is not allowed', tg_table_name, tg_op
    using errcode = 'insufficient_privilege';
end;
$$;


-- =============================================================================
-- 002 PROFILES AND ADMIN ROLES
-- =============================================================================

create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  display_name      text check (display_name is null or char_length(display_name) between 1 and 80),
  country_code      char(2) check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  preferred_currency char(3) check (preferred_currency is null or preferred_currency ~ '^[A-Z]{3}$'),
  account_status    text not null default 'active' check (account_status in ('active', 'suspended')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

alter table public.profiles enable row level security;

-- Explicit revoke then targeted grants.
-- account_status is intentionally NOT in the update grant — only service_role
-- (via admin RPCs in 011) may change it.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, country_code, preferred_currency) on public.profiles to authenticated;
grant all on public.profiles to service_role;

-- ---------------------------------------------------------------------------
-- admin_roles: one row per (user, role).
-- ---------------------------------------------------------------------------
create table public.admin_roles (
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null check (role in (
               'super_admin', 'seller_reviewer', 'product_moderator',
               'finance_reviewer', 'support')),
  granted_by uuid references auth.users (id),
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

alter table public.admin_roles enable row level security;

-- authenticated: select only. Mutations via service_role (011 RPCs).
revoke all on public.admin_roles from anon, authenticated;
grant select on public.admin_roles to authenticated;
grant all on public.admin_roles to service_role;

-- ---------------------------------------------------------------------------
-- private.has_role(p_role)
-- Returns true when the signed-in user holds p_role OR 'super_admin'.
-- Called from RLS policies; security definer so policies can read admin_roles
-- without exposing the table directly.
-- ---------------------------------------------------------------------------
create or replace function private.has_role(p_role text default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_roles r
    where r.user_id = auth.uid()
      and (p_role is null or r.role = p_role or r.role = 'super_admin')
  );
$$;

revoke execute on function private.has_role(text) from public;
grant  execute on function private.has_role(text) to anon, authenticated, service_role;

-- RLS policies
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or private.has_role('support'));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using  (id = auth.uid())
  with check (id = auth.uid());

create policy admin_roles_select on public.admin_roles
  for select to authenticated
  using (user_id = auth.uid() or private.has_role('super_admin'));

-- ---------------------------------------------------------------------------
-- private.handle_new_user()
-- Trigger on auth.users: creates a matching profile row on every sign-up.
-- security definer so it can insert into profiles without a client grant.
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();


-- =============================================================================
-- 003 SELLERS
-- =============================================================================

create table public.seller_applications (
  id              uuid primary key default gen_random_uuid(),
  applicant_id    uuid not null references auth.users (id) on delete cascade,
  shop_name       text not null check (char_length(shop_name) between 3 and 80),
  country_code    char(2) not null check (country_code ~ '^[A-Z]{2}$'),
  main_category   text not null check (char_length(main_category) between 2 and 60),
  -- kyb_reference is set only by the server after calling the KYB provider.
  -- It is intentionally excluded from the authenticated INSERT grant below.
  kyb_reference   text,
  status          text not null default 'submitted'
                  check (status in ('submitted', 'under_review', 'approved', 'rejected', 'withdrawn')),
  -- INTERNAL review data: decision_reason, decided_by, decided_at, kyb_reference.
  -- Never granted to authenticated. Reviewers read them via
  -- public.reviewer_list_seller_applications(); applicants never see them.
  decision_reason text,
  -- applicant_message: reviewer-written text that IS meant for the applicant
  -- (set server-side only; excluded from the INSERT grant).
  applicant_message text check (applicant_message is null or char_length(applicant_message) <= 500),
  decided_by      uuid references auth.users (id),
  decided_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- One open application per user at a time.
create unique index seller_applications_one_open
  on public.seller_applications (applicant_id)
  where status in ('submitted', 'under_review');

create trigger seller_applications_touch before update on public.seller_applications
  for each row execute function private.touch_updated_at();

create table public.sellers (
  id                       uuid primary key default gen_random_uuid(),
  user_id                  uuid not null unique references auth.users (id) on delete restrict,
  application_id           uuid unique references public.seller_applications (id),
  shop_name                text not null check (char_length(shop_name) between 3 and 80),
  country_code             char(2) not null check (country_code ~ '^[A-Z]{2}$'),
  preferred_payout_method  text check (
                             preferred_payout_method is null
                             or char_length(preferred_payout_method) <= 60),
  account_status           text not null default 'active'
                           check (account_status in ('active', 'suspended', 'closed')),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create trigger sellers_touch before update on public.sellers
  for each row execute function private.touch_updated_at();

alter table public.seller_applications enable row level security;
alter table public.sellers enable row level security;

revoke all on public.seller_applications, public.sellers from anon, authenticated;

-- Column-level SELECT: internal review columns (kyb_reference, decision_reason,
-- decided_by, decided_at) are deliberately absent, so no authenticated client
-- (applicant OR reviewer) can read them straight from the table.
grant select (id, applicant_id, shop_name, country_code, main_category,
              status, applicant_message, created_at, updated_at)
  on public.seller_applications to authenticated;
-- kyb_reference, status, decision_*, applicant_message excluded from INSERT.
grant insert (applicant_id, shop_name, country_code, main_category)
  on public.seller_applications to authenticated;

-- preferred_payout_method is the only seller column a seller may update.
-- account_status changes are service_role-only (via 011 RPCs).
grant select                           on public.sellers to authenticated;
grant update (preferred_payout_method) on public.sellers to authenticated;

grant all on public.seller_applications to service_role;
grant all on public.sellers             to service_role;

-- ---------------------------------------------------------------------------
-- private.my_seller_id()
-- Returns the sellers.id for the current user, or NULL if not a seller.
-- Called from RLS policies.
-- ---------------------------------------------------------------------------
create or replace function private.my_seller_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id from public.sellers s where s.user_id = auth.uid() limit 1;
$$;

-- ---------------------------------------------------------------------------
-- private.seller_is_active(p_seller uuid)
-- Returns true when the given seller has account_status = 'active'.
-- Called from RLS policies that must block suspended/closed sellers.
-- ---------------------------------------------------------------------------
create or replace function private.seller_is_active(p_seller uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.sellers s
    where s.id = p_seller and s.account_status = 'active'
  );
$$;

revoke execute on function private.my_seller_id()          from public;
revoke execute on function private.seller_is_active(uuid)  from public;
grant  execute on function private.my_seller_id()          to anon, authenticated, service_role;
grant  execute on function private.seller_is_active(uuid)  to anon, authenticated, service_role;

-- RLS policies
create policy seller_applications_insert_own on public.seller_applications
  for insert to authenticated
  with check (applicant_id = auth.uid() and status = 'submitted');

-- Row access: applicants see only their own rows (safe columns only, per the
-- column grant above). Reviewers use the RPC below instead of the table.
create policy seller_applications_select on public.seller_applications
  for select to authenticated
  using (applicant_id = auth.uid());

-- Applicant-facing view: safe columns only, own rows only.
create view public.my_seller_applications
  with (security_invoker = true) as
select id, shop_name, country_code, main_category, status,
       applicant_message, created_at, updated_at
from public.seller_applications
where applicant_id = auth.uid();

revoke all    on public.my_seller_applications from anon, authenticated;
grant  select on public.my_seller_applications to authenticated;
grant  select on public.my_seller_applications to service_role;

-- Reviewer access: full rows including internal fields, seller_reviewer
-- (or super_admin) only. SECURITY DEFINER because reviewers hold no
-- column grant on the internal fields.
create or replace function public.reviewer_list_seller_applications(
  p_status text default null
)
returns setof public.seller_applications
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_role('seller_reviewer') then
    raise exception 'reviewer_list_seller_applications: permission denied'
      using errcode = 'insufficient_privilege';
  end if;
  return query
    select a.*
    from public.seller_applications a
    where p_status is null or a.status = p_status
    order by a.created_at desc
    limit 200;
end;
$$;

-- Supabase default privileges grant EXECUTE on public-schema functions to
-- anon/authenticated, so revoke from them explicitly, then grant back.
revoke execute on function public.reviewer_list_seller_applications(text)
  from public, anon, authenticated;
grant  execute on function public.reviewer_list_seller_applications(text)
  to authenticated, service_role;

create policy sellers_select on public.sellers
  for select to authenticated
  using (
    user_id = auth.uid()
    or private.has_role('seller_reviewer')
    or private.has_role('finance_reviewer')
  );

create policy sellers_update_own_payout on public.sellers
  for update to authenticated
  using  (user_id = auth.uid())
  with check (user_id = auth.uid());


-- =============================================================================
-- 004 CATALOG
-- =============================================================================

create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name        text not null check (char_length(name) between 2 and 60),
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

create table public.products (
  id                   uuid primary key default gen_random_uuid(),
  seller_id            uuid not null references public.sellers (id) on delete restrict,
  category_id          uuid references public.categories (id),
  name                 text not null check (char_length(name) between 3 and 120),
  description          text check (description is null or char_length(description) <= 2000),
  base_price_usdt      numeric(20,6) not null
                       check (base_price_usdt > 0 and base_price_usdt <= 1000000),
  listing_currency     char(3) check (
                         listing_currency is null or listing_currency ~ '^[A-Z]{3}$'),
  listing_amount_minor bigint check (listing_amount_minor is null or listing_amount_minor >= 0),
  stock                integer not null default 0 check (stock >= 0),
  status               text not null default 'draft'
                       check (status in (
                         'draft', 'pending_review', 'approved', 'rejected', 'archived')),
  moderation_note      text,
  moderated_by         uuid references auth.users (id),
  moderated_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index products_public_browse on public.products (status, category_id);
create index products_by_seller     on public.products (seller_id);

create trigger products_touch before update on public.products
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- private.product_material_edit()
-- When a seller edits a material field (name, description, price, category)
-- on an already-approved product, force it back to pending_review so a
-- moderator re-checks before it re-appears on the storefront.
-- ---------------------------------------------------------------------------
create or replace function private.product_material_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'approved' and (
       new.name            is distinct from old.name
    or new.description     is distinct from old.description
    or new.base_price_usdt is distinct from old.base_price_usdt
    or new.category_id     is distinct from old.category_id
    or new.listing_currency     is distinct from old.listing_currency
    or new.listing_amount_minor is distinct from old.listing_amount_minor
  ) then
    new.status       := 'pending_review';
    new.moderated_by := null;
    new.moderated_at := null;
  end if;
  return new;
end;
$$;

create trigger products_material_edit before update on public.products
  for each row execute function private.product_material_edit();

alter table public.categories enable row level security;
alter table public.products   enable row level security;

revoke all on public.categories, public.products from anon, authenticated;

-- Public reads
grant select on public.categories to anon, authenticated;

-- Column-level SELECT (audit fix, v4). Internal moderation columns are not
-- public: anon gets none of moderation_note / moderated_by / moderated_at;
-- authenticated gets everything EXCEPT moderated_by (staff identity), so sellers
-- can still read their own rejection note. NOTE: `select=*` against products
-- now fails for these roles; clients must list columns explicitly.
-- Keep moderation_note free of internal remarks: any signed-in user can read it
-- on approved products.
grant select (id, seller_id, category_id, name, description, base_price_usdt,
              listing_currency, listing_amount_minor, stock, status,
              created_at, updated_at)
  on public.products to anon;
grant select (id, seller_id, category_id, name, description, base_price_usdt,
              listing_currency, listing_amount_minor, stock, status,
              moderation_note, moderated_at, created_at, updated_at)
  on public.products to authenticated;

-- Sellers may INSERT and UPDATE their own products.
-- status, moderation_* are excluded: only service_role (via 011 RPCs) may set them.
grant insert (seller_id, category_id, name, description,
              base_price_usdt, listing_currency, listing_amount_minor, stock)
  on public.products to authenticated;
grant update (category_id, name, description,
              base_price_usdt, listing_currency, listing_amount_minor, stock)
  on public.products to authenticated;

-- Category admin: only super_admin via policy, but column grant needed.
-- Column-level on BOTH privileges (a bare "insert" before a column list would
-- have granted INSERT on the whole table). RLS still restricts to super_admin.
grant insert (slug, name, is_active, sort_order) on public.categories to authenticated;
grant update (slug, name, is_active, sort_order) on public.categories to authenticated;

grant all on public.categories to service_role;
grant all on public.products   to service_role;

-- RLS policies
create policy categories_public_read on public.categories
  for select to anon, authenticated
  using (is_active or private.has_role('super_admin'));

create policy categories_admin_write on public.categories
  for insert to authenticated
  with check (private.has_role('super_admin'));

create policy categories_admin_update on public.categories
  for update to authenticated
  using  (private.has_role('super_admin'))
  with check (private.has_role('super_admin'));

create policy products_public_read on public.products
  for select to anon, authenticated
  using (status = 'approved' and private.seller_is_active(seller_id));

create policy products_seller_read_own on public.products
  for select to authenticated
  using (seller_id = private.my_seller_id());

create policy products_moderator_read on public.products
  for select to authenticated
  using (private.has_role('product_moderator'));

create policy products_seller_insert on public.products
  for insert to authenticated
  with check (
    seller_id = private.my_seller_id()
    and status = 'draft'
    and private.seller_is_active(seller_id)
  );

create policy products_seller_update_own on public.products
  for update to authenticated
  using (
    seller_id = private.my_seller_id()
    and private.seller_is_active(seller_id)
  )
  with check (
    seller_id = private.my_seller_id()
    and private.seller_is_active(seller_id)
  );


-- =============================================================================
-- 005 FX RATES AND QUOTES
-- =============================================================================

create table public.currencies (
  code         char(3) primary key check (code ~ '^[A-Z]{3}$'),
  name         text not null,
  minor_digits smallint not null check (minor_digits in (0, 2, 3))
);

alter table public.currencies enable row level security;
revoke all on public.currencies from anon, authenticated;
grant select on public.currencies to anon, authenticated;
grant all    on public.currencies to service_role;
create policy currencies_read on public.currencies
  for select to anon, authenticated using (true);

create table public.exchange_rate_snapshots (
  id             uuid primary key default gen_random_uuid(),
  quote_currency char(3) not null references public.currencies (code),
  units_per_usdt numeric(24,10) not null check (units_per_usdt > 0),
  source         text not null check (char_length(source) between 3 and 200),
  is_live        boolean not null default false,
  fetched_at     timestamptz not null,
  valid_until    timestamptz not null,
  created_at     timestamptz not null default now(),
  check (valid_until > fetched_at)
);

create index rate_snapshots_lookup
  on public.exchange_rate_snapshots (quote_currency, fetched_at desc);

alter table public.exchange_rate_snapshots enable row level security;
revoke all on public.exchange_rate_snapshots from anon, authenticated;
grant select on public.exchange_rate_snapshots to anon, authenticated;
grant all    on public.exchange_rate_snapshots to service_role;
create policy rate_snapshots_read on public.exchange_rate_snapshots
  for select to anon, authenticated using (true);

create table public.fx_quotes (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid references auth.users (id) on delete set null,
  purpose            text not null check (purpose in ('checkout', 'withdrawal')),
  rate_snapshot_id   uuid not null references public.exchange_rate_snapshots (id),
  currency           char(3) not null references public.currencies (code),
  usdt_amount        numeric(20,6) not null check (usdt_amount > 0),
  local_amount_minor bigint not null check (local_amount_minor > 0),
  units_per_usdt     numeric(24,10) not null check (units_per_usdt > 0),
  is_live            boolean not null,
  expires_at         timestamptz not null,
  created_at         timestamptz not null default now()
);

create index fx_quotes_by_user on public.fx_quotes (user_id, created_at desc);

alter table public.fx_quotes enable row level security;
revoke all on public.fx_quotes from anon, authenticated;
grant select on public.fx_quotes to authenticated;
grant all    on public.fx_quotes to service_role;
create policy fx_quotes_read_own on public.fx_quotes
  for select to authenticated
  using (user_id = auth.uid() or private.has_role('finance_reviewer'));

-- ---------------------------------------------------------------------------
-- 51 ISO 4217 display currencies.
-- Minor digits verified against the official standard.
-- Corrections from v1: KHR=2, IDR=2, HUF=2, COP=2 (were 0).
-- CLP=0, KRW=0, VND=0, JPY=0 are correct per standard.
-- ---------------------------------------------------------------------------
insert into public.currencies (code, name, minor_digits) values
  ('USD', 'US dollar',           2),
  ('EUR', 'Euro',                2),
  ('GBP', 'British pound',       2),
  ('CAD', 'Canadian dollar',     2),
  ('AUD', 'Australian dollar',   2),
  ('NZD', 'New Zealand dollar',  2),
  ('JPY', 'Japanese yen',        0),
  ('CNY', 'Chinese yuan',        2),
  ('HKD', 'Hong Kong dollar',    2),
  ('SGD', 'Singapore dollar',    2),
  ('KRW', 'South Korean won',    0),
  ('INR', 'Indian rupee',        2),
  ('BDT', 'Bangladeshi taka',    2),
  ('PKR', 'Pakistani rupee',     2),
  ('LKR', 'Sri Lankan rupee',    2),
  ('NPR', 'Nepalese rupee',      2),
  ('KHR', 'Cambodian riel',      2),
  ('THB', 'Thai baht',           2),
  ('VND', 'Vietnamese dong',     0),
  ('IDR', 'Indonesian rupiah',   2),
  ('MYR', 'Malaysian ringgit',   2),
  ('PHP', 'Philippine peso',     2),
  ('SAR', 'Saudi riyal',         2),
  ('AED', 'UAE dirham',          2),
  ('QAR', 'Qatari riyal',        2),
  ('KWD', 'Kuwaiti dinar',       3),
  ('BHD', 'Bahraini dinar',      3),
  ('OMR', 'Omani rial',          3),
  ('ILS', 'Israeli shekel',      2),
  ('TRY', 'Turkish lira',        2),
  ('EGP', 'Egyptian pound',      2),
  ('ZAR', 'South African rand',  2),
  ('NGN', 'Nigerian naira',      2),
  ('KES', 'Kenyan shilling',     2),
  ('GHS', 'Ghanaian cedi',       2),
  ('MAD', 'Moroccan dirham',     2),
  ('CHF', 'Swiss franc',         2),
  ('SEK', 'Swedish krona',       2),
  ('NOK', 'Norwegian krone',     2),
  ('DKK', 'Danish krone',        2),
  ('PLN', 'Polish zloty',        2),
  ('CZK', 'Czech koruna',        2),
  ('HUF', 'Hungarian forint',    2),
  ('RON', 'Romanian leu',        2),
  ('UAH', 'Ukrainian hryvnia',   2),
  ('BRL', 'Brazilian real',      2),
  ('MXN', 'Mexican peso',        2),
  ('ARS', 'Argentine peso',      2),
  ('CLP', 'Chilean peso',        0),
  ('COP', 'Colombian peso',      2),
  ('PEN', 'Peruvian sol',        2)
on conflict (code) do nothing;


-- =============================================================================
-- 006 ORDERS
-- =============================================================================
-- SECURITY NOTE: authenticated clients have NO INSERT on orders or order_items.
-- Order creation is performed exclusively by place_order() in migration 011,
-- which is a security-definer RPC that reads product price, seller_id and stock
-- directly from the database, never from client-supplied values. This prevents
-- price manipulation, seller spoofing and overselling.
-- =============================================================================

create sequence public.order_ref_seq;
-- Supabase default privileges may grant sequence access to anon/authenticated.
revoke all on sequence public.order_ref_seq from public, anon, authenticated;
grant usage, select, update on sequence public.order_ref_seq to service_role;

create table public.orders (
  id                uuid primary key default gen_random_uuid(),
  order_ref         text not null unique
                    default 'ORD-' || lpad(nextval('public.order_ref_seq')::text, 8, '0'),
  buyer_id          uuid not null references auth.users (id) on delete restrict,
  status            text not null default 'pending_payment'
                    check (status in (
                      'pending_payment', 'paid', 'fulfilled', 'cancelled', 'refunded')),
  display_currency  char(3) not null references public.currencies (code),
  quote_id          uuid references public.fx_quotes (id),
  total_usdt        numeric(20,6) not null check (total_usdt > 0),
  total_local_minor bigint check (total_local_minor is null or total_local_minor > 0),
  paid_at           timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index orders_by_buyer on public.orders (buyer_id, created_at desc);

create trigger orders_touch before update on public.orders
  for each row execute function private.touch_updated_at();

create table public.order_items (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references public.orders (id)   on delete restrict,
  product_id      uuid not null references public.products (id) on delete restrict,
  seller_id       uuid not null references public.sellers (id)  on delete restrict,
  -- product_name is snapshotted at order time (product name may change later).
  product_name    text not null,
  unit_price_usdt numeric(20,6) not null check (unit_price_usdt > 0),
  quantity        integer not null check (quantity between 1 and 99),
  line_total_usdt numeric(20,6) not null check (line_total_usdt > 0),
  check (line_total_usdt = unit_price_usdt * quantity)
);

create index order_items_by_order  on public.order_items (order_id);
create index order_items_by_seller on public.order_items (seller_id);

alter table public.orders      enable row level security;
alter table public.order_items enable row level security;

-- authenticated: SELECT only. No INSERT/UPDATE from client.
-- INSERT is done exclusively by service_role (via place_order() in 011).
revoke all on public.orders, public.order_items from anon, authenticated;
grant select on public.orders      to authenticated;
grant select on public.order_items to authenticated;
grant all    on public.orders      to service_role;
grant all    on public.order_items to service_role;

-- RLS policies
create policy orders_read on public.orders
  for select to authenticated
  using (
    buyer_id = auth.uid()
    or private.has_role('finance_reviewer')
    or private.has_role('support')
  );

-- Sellers do NOT have direct SELECT on order_items.
-- They see their own lines only via seller_order_lines() in migration 011,
-- which is a security-definer function that strips buyer identity.
create policy order_items_read on public.order_items
  for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id and o.buyer_id = auth.uid()
    )
    or private.has_role('finance_reviewer')
  );


-- =============================================================================
-- 007 PAYMENTS
-- =============================================================================
-- SECURITY NOTE: authenticated clients have NO INSERT on payments or
-- payment_provider_events. All payment recording is done by service_role
-- (via apply_payment() in migration 011).
-- =============================================================================

-- Raw webhook log. Written only by service_role (webhook handler).
-- append-only via block_mutation() triggers.
create table public.payment_provider_events (
  id                bigint generated always as identity primary key,
  provider          text not null check (char_length(provider) between 2 and 40),
  provider_event_id text not null,
  event_type        text not null,
  signature_valid   boolean not null,
  -- raw_payload: the provider's untouched body (needed for signature
  -- re-verification and disputes). May contain personal and payment data.
  -- Readable ONLY by service_role. Nulled by the controlled purge path below.
  raw_payload       jsonb,
  -- redacted_payload: allow-list copy written by the webhook handler at insert
  -- time; the only payload finance_reviewer may read.
  redacted_payload  jsonb not null default '{}'::jsonb,
  payload_purged_at timestamptz,
  received_at       timestamptz not null default now(),
  unique (provider, provider_event_id),
  check (raw_payload is not null or payload_purged_at is not null)
);

-- Guard: rows are append-only EXCEPT one controlled transition — raw_payload
-- may be set to NULL (with payload_purged_at stamped) once, and nothing else
-- may change. DELETE is always refused. Truncate is blocked further below.
create or replace function private.payment_events_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and old.raw_payload is not null
     and new.raw_payload is null
     and old.payload_purged_at is null
     and new.payload_purged_at is not null
     and (new.id, new.provider, new.provider_event_id, new.event_type,
          new.signature_valid, new.redacted_payload, new.received_at)
         is not distinct from
         (old.id, old.provider, old.provider_event_id, old.event_type,
          old.signature_valid, old.redacted_payload, old.received_at)
  then
    return new;
  end if;
  raise exception 'table % is append-only: % is not allowed', tg_table_name, tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger payment_events_append_only
  before update or delete on public.payment_provider_events
  for each row execute function private.payment_events_guard();

create trigger payment_events_no_truncate
  before truncate on public.payment_provider_events
  for each statement execute function private.block_mutation();

create table public.payments (
  id                           uuid primary key default gen_random_uuid(),
  order_id                     uuid not null references public.orders (id)     on delete restrict,
  quote_id                     uuid not null references public.fx_quotes (id),
  provider                     text not null check (char_length(provider) between 2 and 40),
  provider_payment_id          text not null,
  status                       text not null check (status in ('succeeded', 'refunded')),
  currency                     char(3) not null references public.currencies (code),
  amount_local_minor           bigint not null check (amount_local_minor > 0),
  amount_usdt                  numeric(20,6) not null check (amount_usdt > 0),
  verified_rate_units_per_usdt numeric(24,10) not null check (verified_rate_units_per_usdt > 0),
  rate_source                  text not null,
  rate_is_live                 boolean not null,
  provider_fee_local_minor     bigint not null default 0 check (provider_fee_local_minor >= 0),
  provider_fee_usdt            numeric(20,6) not null default 0 check (provider_fee_usdt >= 0),
  verified_at                  timestamptz not null,
  recorded_at                  timestamptz not null default now(),
  unique (provider, provider_payment_id)
);

create index payments_by_order on public.payments (order_id);

alter table public.payment_provider_events enable row level security;
alter table public.payments                enable row level security;

-- authenticated: SELECT only (filtered by RLS). No INSERT from client.
revoke all on public.payment_provider_events, public.payments from anon, authenticated;
grant select on public.payments                to authenticated;
-- payment_provider_events: column-level SELECT, raw_payload EXCLUDED.
-- (RLS below additionally limits rows to finance_reviewer.)
grant select (id, provider, provider_event_id, event_type, signature_valid,
              redacted_payload, payload_purged_at, received_at)
  on public.payment_provider_events to authenticated;
grant all    on public.payments                to service_role;

-- service_role on payment_provider_events: least privilege. It may read and
-- insert, and may update ONLY the two purge columns (the guard trigger then
-- restricts that update to the single NULL-out transition). No DELETE/TRUNCATE.
revoke all on public.payment_provider_events from service_role;
grant select, insert on public.payment_provider_events to service_role;
grant update (raw_payload, payload_purged_at)
  on public.payment_provider_events to service_role;

-- -----------------------------------------------------------------------------
-- REDACTION AND RETENTION REQUIREMENTS for payment_provider_events
-- (documentation only; enforcement code arrives in later migrations/Edge
--  Functions, which do not exist yet):
--  1. The webhook handler MUST verify the provider signature before insert and
--     record the result in signature_valid. Rows with signature_valid = false
--     must never trigger payment application.
--  2. redacted_payload MUST be built from an allow-list of fields (event id,
--     type, payment id, amount, currency, status, timestamps). Never copy
--     card numbers, CVV, full names, emails, phone numbers, addresses, bank
--     account numbers, auth tokens or webhook secrets into it.
--  3. raw_payload is service_role-only. It must never be returned by any RPC,
--     view or Edge Function response to a client or to finance_reviewer.
--  4. Retention: choose a fixed retention window for raw_payload with legal /
--     compliance input before launch. After it, a scheduled server job sets
--     raw_payload = NULL and payload_purged_at = now() (the only UPDATE the
--     guard permits). redacted_payload and the row itself are retained.
--  5. Logs, error reports and backups must not echo raw_payload either.
-- -----------------------------------------------------------------------------

-- RLS policies
create policy payments_read on public.payments
  for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id and o.buyer_id = auth.uid()
    )
    or private.has_role('finance_reviewer')
  );

create policy payment_events_read on public.payment_provider_events
  for select to authenticated
  using (private.has_role('finance_reviewer'));


-- =============================================================================
-- 008 PLATFORM SETTINGS AND LEDGER
-- =============================================================================

create table public.platform_settings (
  id                  smallint primary key default 1 check (id = 1),
  marketplace_fee_pct numeric(6,3) not null default 8
                      check (marketplace_fee_pct between 0 and 30),
  fx_fee_pct          numeric(6,3) not null default 0.5
                      check (fx_fee_pct between 0 and 10),
  payout_spread_pct   numeric(6,3) not null default 1
                      check (payout_spread_pct between 0 and 10),
  seller_hold_days    integer not null default 7
                      check (seller_hold_days between 0 and 60),
  min_withdrawal_usdt numeric(20,6) not null default 20
                      check (min_withdrawal_usdt > 0),
  -- IMPORTANT: set allow_demo_rates = false before accepting real payments.
  allow_demo_rates    boolean not null default true,
  updated_at          timestamptz not null default now(),
  -- updated_by is force-set by update_platform_settings(); never client-supplied.
  updated_by          uuid references auth.users (id)
);

insert into public.platform_settings (id) values (1);

create trigger platform_settings_touch before update on public.platform_settings
  for each row execute function private.touch_updated_at();

alter table public.platform_settings enable row level security;

-- Everyone may read settings (fees, hold period, etc.).
-- NO one may update directly via REST/client. Use update_platform_settings() below.
revoke all on public.platform_settings from anon, authenticated;
grant select on public.platform_settings to anon, authenticated;
grant all    on public.platform_settings to service_role;

create policy platform_settings_read on public.platform_settings
  for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- public.update_platform_settings(...)
-- The ONLY way for super_admins to change platform settings.
-- security definer so it can UPDATE the table (which has no UPDATE RLS policy
-- open to authenticated). Force-stamps updated_by = auth.uid() so the audit
-- trail cannot be forged.
-- ---------------------------------------------------------------------------
create or replace function public.update_platform_settings(
  p_marketplace_fee_pct numeric(6,3)  default null,
  p_fx_fee_pct          numeric(6,3)  default null,
  p_payout_spread_pct   numeric(6,3)  default null,
  p_seller_hold_days    integer       default null,
  p_min_withdrawal_usdt numeric(20,6) default null,
  p_allow_demo_rates    boolean       default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Authorization: super_admin only.
  if not private.has_role('super_admin') then
    raise exception 'update_platform_settings: permission denied'
      using errcode = 'insufficient_privilege';
  end if;

  update public.platform_settings
  set
    marketplace_fee_pct = coalesce(p_marketplace_fee_pct, marketplace_fee_pct),
    fx_fee_pct          = coalesce(p_fx_fee_pct,          fx_fee_pct),
    payout_spread_pct   = coalesce(p_payout_spread_pct,   payout_spread_pct),
    seller_hold_days    = coalesce(p_seller_hold_days,     seller_hold_days),
    min_withdrawal_usdt = coalesce(p_min_withdrawal_usdt,  min_withdrawal_usdt),
    allow_demo_rates    = coalesce(p_allow_demo_rates,     allow_demo_rates),
    -- Force-stamp who made the change; client cannot supply this.
    updated_by          = auth.uid()
  where id = 1;
end;
$$;

-- Only authenticated (super_admin checked inside) and service_role may call this.
revoke execute on function public.update_platform_settings(
  numeric, numeric, numeric, integer, numeric, boolean) from public, anon, authenticated;
grant  execute on function public.update_platform_settings(
  numeric, numeric, numeric, integer, numeric, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- ledger_entries: append-only financial ledger.
-- INSERT: service_role only (via apply_payment / request_withdrawal in 011).
-- SELECT: seller sees own rows; finance_reviewer sees all.
-- UPDATE / DELETE / TRUNCATE: blocked for ALL roles by trigger.
-- ---------------------------------------------------------------------------
create table public.ledger_entries (
  id            bigint generated always as identity primary key,
  -- entry_key: idempotency key — unique across the ledger.
  entry_key     text not null unique check (char_length(entry_key) between 3 and 200),
  seller_id     uuid not null references public.sellers (id) on delete restrict,
  entry_type    text not null check (entry_type in (
                  'sale_gross', 'marketplace_fee', 'payment_fee', 'fx_cost',
                  'refund_reversal', 'withdrawal_hold', 'withdrawal_release', 'adjustment')),
  amount_usdt   numeric(20,6) not null check (amount_usdt <> 0),
  order_id      uuid references public.orders (id)      on delete restrict,
  order_line_id uuid references public.order_items (id) on delete restrict,
  payment_id    uuid references public.payments (id)    on delete restrict,
  -- withdrawal_id FK is added in 009 after withdrawal_requests exists.
  withdrawal_id uuid,
  available_at  timestamptz not null,
  source        text not null check (source in (
                  'payment_verified', 'withdrawal_request',
                  'withdrawal_review', 'admin_adjustment')),
  memo          text check (memo is null or char_length(memo) <= 300),
  actor_id      uuid references auth.users (id),
  created_at    timestamptz not null default now(),
  -- Sign constraints: credits are positive, debits are negative.
  check (
       (entry_type in ('sale_gross', 'withdrawal_release') and amount_usdt > 0)
    or (entry_type in ('marketplace_fee', 'payment_fee', 'fx_cost',
                       'refund_reversal', 'withdrawal_hold')  and amount_usdt < 0)
    or (entry_type = 'adjustment' and memo is not null)
  )
);

create index ledger_by_seller on public.ledger_entries (seller_id, available_at);

create trigger ledger_append_only
  before update or delete on public.ledger_entries
  for each row execute function private.block_mutation();

create trigger ledger_no_truncate
  before truncate on public.ledger_entries
  for each statement execute function private.block_mutation();

alter table public.ledger_entries enable row level security;

-- authenticated: SELECT only (via RLS). No INSERT from client.
revoke all on public.ledger_entries from anon, authenticated;
grant select on public.ledger_entries to authenticated;
grant all    on public.ledger_entries to service_role;

create policy ledger_read on public.ledger_entries
  for select to authenticated
  using (
    seller_id = private.my_seller_id()
    or private.has_role('finance_reviewer')
  );

-- ---------------------------------------------------------------------------
-- private.available_balance(p_seller uuid)
-- Returns the available (hold period elapsed) USDT balance for a seller.
-- Called by validate_withdrawal_request() in migration 011.
-- NOT exposed to authenticated clients — they use seller_balances view.
-- EXECUTE granted only to service_role.
-- ---------------------------------------------------------------------------
create or replace function private.available_balance(p_seller uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    sum(l.amount_usdt) filter (where l.available_at <= now()),
    0
  )
  from public.ledger_entries l
  where l.seller_id = p_seller;
$$;

-- Revoke from public (which includes authenticated), grant only to service_role.
revoke execute on function private.available_balance(uuid) from public;
grant  execute on function private.available_balance(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- seller_balances view
-- security_invoker = true: the view runs as the CALLING user, so its access
-- to sellers and ledger_entries is filtered by the caller's own RLS policies.
-- A seller sees only their own row; finance_reviewer sees all.
-- ---------------------------------------------------------------------------
create view public.seller_balances
  with (security_invoker = true) as
select
  s.id as seller_id,
  coalesce(sum(l.amount_usdt), 0)
    as total_usdt,
  coalesce(sum(l.amount_usdt) filter (where l.available_at <= now()), 0)
    as available_usdt,
  coalesce(sum(l.amount_usdt) filter (where l.available_at >  now()), 0)
    as pending_usdt
from public.sellers s
left join public.ledger_entries l on l.seller_id = s.id
group by s.id;

revoke all   on public.seller_balances from anon, authenticated;
grant  select on public.seller_balances to authenticated;
grant  select on public.seller_balances to service_role;


-- =============================================================================
-- 009 WITHDRAWALS
-- =============================================================================
-- SECURITY NOTE: authenticated clients have NO INSERT on withdrawal_requests.
-- Withdrawal creation is performed exclusively by a request_withdrawal() RPC
-- in migration 011 (NOT YET WRITTEN), a security-definer function that MUST:
--   1. Verify the caller IS the seller (sellers.user_id = auth.uid()).
--   2. Verify the seller is active.
--   3. For 'local', verify ALL of:
--        - payout_account.seller_id = the caller's seller (account ownership)
--        - payout_account.is_verified = true
--        - payout_method.is_connected = true (provider connection)
--        - payout_method.country_code = sellers.country_code (seller and
--          method country agree)
--        - withdrawal currency = payout_method.currency
--        - quote.purpose = 'withdrawal', quote.currency = withdrawal currency,
--          quote.expires_at > now(), quote.user_id = auth.uid()
--   4. For 'usdt': verifies network is enabled.
--   5. Verifies available_balance >= amount_usdt (FOR UPDATE lock on seller row).
--   6. Inserts the withdrawal_request and the matching withdrawal_hold
--      ledger entry atomically.
-- =============================================================================

create sequence public.withdrawal_ref_seq;
revoke all on sequence public.withdrawal_ref_seq from public, anon, authenticated;
grant usage, select, update on sequence public.withdrawal_ref_seq to service_role;

create table public.withdrawal_network_fees (
  network    text primary key check (network in ('TRC20', 'BEP20', 'ERC20')),
  fee_usdt   numeric(20,6) not null check (fee_usdt >= 0),
  is_enabled boolean not null default true
);

insert into public.withdrawal_network_fees (network, fee_usdt) values
  ('TRC20', 1),
  ('BEP20', 0.3),
  ('ERC20', 4);

-- Local payout methods by country.
-- is_connected = false until a provider integration is wired in (011+).
create table public.payout_methods (
  id           uuid primary key default gen_random_uuid(),
  country_code char(2) not null check (country_code ~ '^[A-Z]{2}$'),
  method_name  text not null check (char_length(method_name) between 2 and 60),
  currency     char(3) not null references public.currencies (code),
  fee_pct      numeric(6,3) not null check (fee_pct >= 0 and fee_pct <= 10),
  is_connected boolean not null default false,
  unique (country_code, method_name)
);

-- Seller payout accounts.
-- vault_secret_id: populated ONLY by service_role after Vault integration.
-- Full account numbers are NEVER stored in plain text in this table.
create table public.seller_payout_accounts (
  id               uuid primary key default gen_random_uuid(),
  seller_id        uuid not null references public.sellers (id)        on delete restrict,
  payout_method_id uuid not null references public.payout_methods (id),
  masked_label     text not null check (char_length(masked_label) between 4 and 40),
  vault_secret_id  uuid,     -- written by service_role only
  is_verified      boolean not null default false,  -- set by service_role only
  created_at       timestamptz not null default now()
);

create table public.withdrawal_requests (
  id                   uuid primary key default gen_random_uuid(),
  reference            text not null unique
                       default 'WD' || lpad(nextval('public.withdrawal_ref_seq')::text, 8, '0'),
  seller_id            uuid not null references public.sellers (id) on delete restrict,
  method               text not null check (method in ('usdt', 'local')),
  amount_usdt          numeric(20,6) not null check (amount_usdt > 0),
  fee_usdt             numeric(20,6) not null default 0 check (fee_usdt >= 0),
  net_usdt             numeric(20,6) not null check (net_usdt > 0),
  -- Option A: USDT on-chain
  network              text references public.withdrawal_network_fees (network),
  destination_address  text,
  network_fee_usdt     numeric(20,6) check (network_fee_usdt is null or network_fee_usdt >= 0),
  -- Option B: local bank or mobile wallet
  payout_account_id    uuid references public.seller_payout_accounts (id),
  currency             char(3) references public.currencies (code),
  quote_id             uuid references public.fx_quotes (id),
  local_amount_minor   bigint check (local_amount_minor is null or local_amount_minor > 0),
  -- Status
  status               text not null default 'pending_review'
                       check (status in ('pending_review', 'approved', 'rejected', 'completed')),
  reviewed_by          uuid references auth.users (id),
  reviewed_at          timestamptz,
  review_note          text check (review_note is null or char_length(review_note) <= 500),
  completion_reference text check (completion_reference is null
                                   or char_length(completion_reference) <= 120),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  -- net_usdt must equal amount minus all fees.
  check (net_usdt = amount_usdt - fee_usdt - coalesce(network_fee_usdt, 0)),
  -- Method exclusivity: usdt and local fields are mutually exclusive.
  check (
       (method = 'usdt'
          and network is not null
          and destination_address is not null
          and network_fee_usdt is not null
          and payout_account_id is null
          and currency is null
          and quote_id is null
          and local_amount_minor is null)
    or (method = 'local'
          and payout_account_id is not null
          and currency is not null
          and quote_id is not null
          and local_amount_minor is not null
          and network is null
          and destination_address is null
          and network_fee_usdt is null)
  )
);

create index withdrawals_by_seller on public.withdrawal_requests (seller_id, created_at desc);

create trigger withdrawals_touch before update on public.withdrawal_requests
  for each row execute function private.touch_updated_at();

-- Status-change audit trail — append-only.
create table public.withdrawal_status_history (
  id            bigint generated always as identity primary key,
  withdrawal_id uuid not null references public.withdrawal_requests (id) on delete restrict,
  from_status   text,
  to_status     text not null,
  actor_id      uuid references auth.users (id),
  note          text,
  created_at    timestamptz not null default now()
);

create trigger withdrawal_history_append_only
  before update or delete on public.withdrawal_status_history
  for each row execute function private.block_mutation();

create trigger withdrawal_history_no_truncate
  before truncate on public.withdrawal_status_history
  for each statement execute function private.block_mutation();

-- Now that withdrawal_requests exists, add the deferred FK on ledger_entries.
alter table public.ledger_entries
  add constraint ledger_withdrawal_fk
  foreign key (withdrawal_id)
  references public.withdrawal_requests (id)
  on delete restrict;

-- Enable RLS on all 009 tables.
alter table public.withdrawal_network_fees    enable row level security;
alter table public.payout_methods             enable row level security;
alter table public.seller_payout_accounts     enable row level security;
alter table public.withdrawal_requests        enable row level security;
alter table public.withdrawal_status_history  enable row level security;

-- ---------------------------------------------------------------------------
-- Table privileges — 009
-- ---------------------------------------------------------------------------

-- Revoke all first.
revoke all on
  public.withdrawal_network_fees,
  public.payout_methods,
  public.seller_payout_accounts,
  public.withdrawal_requests,
  public.withdrawal_status_history
from anon, authenticated;

-- Public reads: network fee table and payout methods (for display in UI).
grant select on public.withdrawal_network_fees to anon, authenticated;
grant select on public.payout_methods          to anon, authenticated;

-- seller_payout_accounts:
--   SELECT: restricted columns (vault_secret_id EXCLUDED — never client-readable).
--   INSERT: seller may add their own account (vault_secret_id, is_verified EXCLUDED).
--   UPDATE: seller may rename only (masked_label).
grant select (id, seller_id, payout_method_id, masked_label, is_verified, created_at)
  on public.seller_payout_accounts to authenticated;
grant insert (seller_id, payout_method_id, masked_label)
  on public.seller_payout_accounts to authenticated;
grant update (masked_label)
  on public.seller_payout_accounts to authenticated;

-- withdrawal_requests and status_history: SELECT only for authenticated.
-- INSERT is exclusively via service_role (validate_withdrawal_request() in 011).
grant select on public.withdrawal_requests       to authenticated;
grant select on public.withdrawal_status_history to authenticated;

-- service_role gets full access to all tables and sequences.
grant all on public.withdrawal_network_fees    to service_role;
grant all on public.payout_methods             to service_role;
grant all on public.seller_payout_accounts     to service_role;
grant all on public.withdrawal_requests        to service_role;
grant all on public.withdrawal_status_history  to service_role;

-- ---------------------------------------------------------------------------
-- RLS policies — 009
-- ---------------------------------------------------------------------------

create policy network_fees_read on public.withdrawal_network_fees
  for select to anon, authenticated using (true);

create policy payout_methods_read on public.payout_methods
  for select to anon, authenticated using (true);

create policy payout_accounts_read_own on public.seller_payout_accounts
  for select to authenticated
  using (
    seller_id = private.my_seller_id()
    or private.has_role('finance_reviewer')
  );

create policy payout_accounts_insert on public.seller_payout_accounts
  for insert to authenticated
  with check (
    seller_id = private.my_seller_id()
    and private.seller_is_active(seller_id)
  );

-- Sellers may rename their own active payout accounts only.
create policy payout_accounts_update_label on public.seller_payout_accounts
  for update to authenticated
  using  (seller_id = private.my_seller_id() and private.seller_is_active(seller_id))
  with check (seller_id = private.my_seller_id());

create policy withdrawals_read on public.withdrawal_requests
  for select to authenticated
  using (
    seller_id = private.my_seller_id()
    or private.has_role('finance_reviewer')
  );

create policy withdrawal_history_read on public.withdrawal_status_history
  for select to authenticated
  using (
    private.has_role('finance_reviewer')
    or exists (
      select 1 from public.withdrawal_requests w
      where w.id = withdrawal_id
        and w.seller_id = private.my_seller_id()
    )
  );

-- ---------------------------------------------------------------------------
-- private.validate_payout_account()
-- Runs on every INSERT into seller_payout_accounts (any role). Enforces that
-- the payout method's country equals the seller's country. Provider connection
-- and verification are enforced at withdrawal time (see 009 header / 011).
-- ---------------------------------------------------------------------------
create or replace function private.validate_payout_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seller_country char(2);
  v_method_country char(2);
begin
  select s.country_code into v_seller_country
    from public.sellers s where s.id = new.seller_id;
  select m.country_code into v_method_country
    from public.payout_methods m where m.id = new.payout_method_id;

  if v_seller_country is null
     or v_method_country is null
     or v_seller_country <> v_method_country then
    raise exception 'payout method country does not match seller country'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger payout_accounts_validate
  before insert on public.seller_payout_accounts
  for each row execute function private.validate_payout_account();

commit;

-- =============================================================================
-- END OF COMBINED MIGRATION 001–009  (corrected v4; UNTESTED)
--
-- AFTER RUNNING THIS FILE:
--   1. Grant yourself super_admin:
--        insert into public.admin_roles (user_id, role)
--        values ('<your auth.uid()>', 'super_admin');
--      (Run this as the postgres role in the SQL editor, not via the client.)
--   2. Run 010_audit_logs.sql
--   3. Run 011_business_functions.sql  ← place_order, apply_payment,
--                                         request_withdrawal,
--                                         seller_order_lines live here.
--      request_withdrawal MUST implement every check listed in the 009 header
--      (seller ownership, active seller, account ownership, is_verified,
--      is_connected, seller/method country, currency, quote purpose/currency/
--      expiry/owner, minimum, available balance under a row lock).
--   4. Run 012_seed_reference_data.sql
--   5. Run 013_security_self_check.sql
--   6. Set allow_demo_rates = false before accepting real payments:
--        select public.update_platform_settings(p_allow_demo_rates => false);
-- =============================================================================
