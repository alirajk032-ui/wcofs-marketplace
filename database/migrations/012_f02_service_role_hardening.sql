-- =============================================================================
-- 012_f02_service_role_hardening.sql
--
-- STATUS: DRAFTED, NOT EXECUTED. This file has not been run against any
-- database, including the disposable local scratch PostgreSQL cluster used
-- throughout this project's earlier testing (wcofs_validation/). It is a
-- faithful SQL implementation of the design already reviewed and approved
-- in security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md (decisions D-1
-- through D-6), written now so the admin UI (app/admin/*) has a real,
-- correctly-shaped contract to call. It must be independently reviewed,
-- then explicitly approved for execution, then actually run on a
-- disposable scratch database and verified against the existing 183
-- functional + 21 concurrency tests before being considered for Supabase —
-- none of which has happened yet.
--
-- Depends on (and must only be applied after, in order):
--   database/original/wcofs_combined_001_009.sql   (v4, frozen, unchanged)
--   database/original/010_audit_logs.sql            (v3, frozen, unchanged)
--   database/original/011_business_functions.sql    (v2, frozen, unchanged)
-- PATCH_F01 is a separate, still-unmerged concern and is NOT required or
-- assumed by this file.
--
-- Implements, per D-1 through D-6:
--   1. Two-person ledger adjustment: ledger_adjustment_requests table +
--      request_ledger_adjustment() / approve_ledger_adjustment(), approver
--      must differ from requester, no self-approval.
--   2. Evidence-backed payout verification: new seller columns +
--      verify_payout_account(), invalidated whenever the payout address
--      changes.
--   3. Seller suspension: suspend_seller() / reinstate_seller() — blocks
--      new orders/products, preserves fulfillment of already-paid orders.
--   4. Product moderation: approve_product() / reject_product() with a
--      mandatory reason on rejection and no self-approval (admin cannot
--      moderate a seller account they control).
--   5. Two-person, no-self-elevation role grants: role_grant_requests
--      table + request_role_grant() / approve_role_grant().
--   6. Staged sequencing (D-6): this file only adds objects and functions;
--      it does not revoke any existing service_role grant. Tightening
--      service_role's direct write access is a separate, later migration,
--      once the replacement functions below are tested and in use.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 0. Columns needed on existing tables (additive only — no original column
--    is altered or dropped).
-- ---------------------------------------------------------------------------

alter table public.sellers
  add column if not exists suspended_at      timestamptz,
  add column if not exists suspended_reason  text,
  add column if not exists suspended_by      uuid references auth.users(id),
  add column if not exists payout_account_verified_at timestamptz,
  add column if not exists payout_account_verified_by  uuid references auth.users(id),
  add column if not exists payout_account_evidence_ref  text; -- pointer to evidence (e.g. a support-ticket id), never the evidence itself

alter table public.products
  add column if not exists rejection_reason text;

-- ---------------------------------------------------------------------------
-- 1. Ledger adjustment requests (two-person approval, no self-approval)
-- ---------------------------------------------------------------------------

create table if not exists public.ledger_adjustment_requests (
  id            uuid primary key default gen_random_uuid(),
  seller_id     uuid not null references public.sellers(id),
  amount        numeric(20,6) not null,      -- positive = credit, negative = debit
  reason        text not null,
  requested_by  uuid not null references auth.users(id),
  status        text not null default 'pending' check (status in ('pending','approved','rejected')),
  approved_by   uuid references auth.users(id),
  ledger_entry_id uuid references public.ledger_entries(id),
  created_at    timestamptz not null default now(),
  decided_at    timestamptz
);

alter table public.ledger_adjustment_requests enable row level security;

create policy ledger_adjustment_requests_admin_select
  on public.ledger_adjustment_requests for select
  using (private.has_role('super_admin') or private.has_role('finance_reviewer'));

-- No direct INSERT/UPDATE policy for any role: all writes happen inside the
-- SECURITY DEFINER functions below, exactly as the original schema does for
-- withdrawal_status_history and other append-only tables.

create or replace function public.request_ledger_adjustment(
  p_seller_id uuid,
  p_amount    numeric,
  p_reason    text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not (private.has_role('super_admin') or private.has_role('finance_reviewer')) then
    raise exception 'finance_reviewer or super_admin role required' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'a reason is required for a ledger adjustment' using errcode = 'invalid_parameter_value';
  end if;
  if p_amount = 0 then
    raise exception 'amount must not be zero' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.ledger_adjustment_requests (seller_id, amount, reason, requested_by)
  values (p_seller_id, p_amount, p_reason, auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.approve_ledger_adjustment(
  p_request_id uuid,
  p_approve    boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.ledger_adjustment_requests%rowtype;
  v_entry_id uuid;
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required to decide a ledger adjustment' using errcode = 'insufficient_privilege';
  end if;

  select * into v_req from public.ledger_adjustment_requests
   where id = p_request_id
     for update;
  if not found then
    raise exception 'ledger adjustment request not found' using errcode = 'no_data_found';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'ledger adjustment request already decided' using errcode = 'invalid_parameter_value';
  end if;
  if v_req.requested_by = auth.uid() then
    raise exception 'a ledger adjustment cannot be approved by the same user who requested it'
      using errcode = 'insufficient_privilege';
  end if;

  if not p_approve then
    update public.ledger_adjustment_requests
       set status = 'rejected', approved_by = auth.uid(), decided_at = now()
     where id = p_request_id;
    return;
  end if;

  -- Set a marker read only by the F-04 audit trigger (database/migrations/
  -- 013_f04_audit_hardening.sql) for classification. It is NEVER a
  -- suppression mechanism and NEVER a security control — see
  -- security/design/STEP2_F04_AUDIT_HARDENING_DESIGN.md section 4.6.
  perform set_config('wcofs.via_function', 'approve_ledger_adjustment', true);

  insert into public.ledger_entries (seller_id, entry_type, amount, available_at, reference_id)
  values (v_req.seller_id, 'admin_adjustment', v_req.amount, now(), v_req.id)
  returning id into v_entry_id;

  update public.ledger_adjustment_requests
     set status = 'approved', approved_by = auth.uid(), decided_at = now(), ledger_entry_id = v_entry_id
   where id = p_request_id;
end;
$$;

grant execute on function public.request_ledger_adjustment(uuid, numeric, text) to authenticated;
grant execute on function public.approve_ledger_adjustment(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Evidence-backed payout verification
-- ---------------------------------------------------------------------------

create or replace function public.verify_payout_account(
  p_seller_id    uuid,
  p_evidence_ref text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required to verify a payout account' using errcode = 'insufficient_privilege';
  end if;
  if p_evidence_ref is null or length(trim(p_evidence_ref)) = 0 then
    raise exception 'an evidence reference is required' using errcode = 'invalid_parameter_value';
  end if;

  update public.sellers
     set payout_account_verified_at = now(),
         payout_account_verified_by = auth.uid(),
         payout_account_evidence_ref = p_evidence_ref
   where id = p_seller_id;
end;
$$;

grant execute on function public.verify_payout_account(uuid, text) to authenticated;

-- Invalidate verification the instant a seller's payout address/network
-- changes, so an old evidence reference can never cover a new address.
create or replace function private.invalidate_payout_verification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.payout_address is distinct from old.payout_address
     or new.payout_network is distinct from old.payout_network then
    new.payout_account_verified_at := null;
    new.payout_account_verified_by := null;
    new.payout_account_evidence_ref := null;
    new.address_checksum_status := 'unverified';
  end if;
  return new;
end;
$$;

drop trigger if exists zz_invalidate_payout_verification on public.sellers;
create trigger zz_invalidate_payout_verification
  before update on public.sellers
  for each row execute function private.invalidate_payout_verification();

-- ---------------------------------------------------------------------------
-- 3. Seller suspension
-- ---------------------------------------------------------------------------

create or replace function public.suspend_seller(
  p_seller_id uuid,
  p_reason    text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required to suspend a seller' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'a reason is required to suspend a seller' using errcode = 'invalid_parameter_value';
  end if;

  update public.sellers
     set status = 'suspended', suspended_at = now(), suspended_reason = p_reason, suspended_by = auth.uid()
   where id = p_seller_id
     and status = 'active';
  if not found then
    raise exception 'seller not found or not active' using errcode = 'no_data_found';
  end if;
end;
$$;

create or replace function public.reinstate_seller(p_seller_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required to reinstate a seller' using errcode = 'insufficient_privilege';
  end if;

  update public.sellers
     set status = 'active', suspended_at = null, suspended_reason = null, suspended_by = null
   where id = p_seller_id
     and status = 'suspended';
  if not found then
    raise exception 'seller not found or not suspended' using errcode = 'no_data_found';
  end if;
end;
$$;

grant execute on function public.suspend_seller(uuid, text) to authenticated;
grant execute on function public.reinstate_seller(uuid) to authenticated;

-- A suspended seller cannot have NEW products placed into an order, but an
-- already-paid order's existing order_items must still be fulfillable, per
-- the explicit D-3 decision. This enforces it at the product-visibility
-- level: place_order (frozen, unchanged) only ever selects from products
-- with status = 'active', and this trigger forces every active product of
-- a newly-suspended seller out of that set without touching order_items of
-- past orders.
create or replace function private.archive_products_on_suspension()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'suspended' and old.status = 'active' then
    update public.products set status = 'archived'
     where seller_id = new.id and status = 'active';
  end if;
  return new;
end;
$$;

drop trigger if exists zz_archive_products_on_suspension on public.sellers;
create trigger zz_archive_products_on_suspension
  after update on public.sellers
  for each row execute function private.archive_products_on_suspension();

-- ---------------------------------------------------------------------------
-- 4. Product moderation (no self-approval)
-- ---------------------------------------------------------------------------

create or replace function public.approve_product(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seller_profile uuid;
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required to approve a product' using errcode = 'insufficient_privilege';
  end if;

  select s.profile_id into v_seller_profile
    from public.products p join public.sellers s on s.id = p.seller_id
   where p.id = p_product_id;
  if not found then
    raise exception 'product not found' using errcode = 'no_data_found';
  end if;
  if v_seller_profile = auth.uid() then
    raise exception 'an admin cannot approve a product belonging to their own seller account'
      using errcode = 'insufficient_privilege';
  end if;

  update public.products
     set status = 'active', rejection_reason = null
   where id = p_product_id
     and status = 'pending_review';
  if not found then
    raise exception 'product not pending review' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

create or replace function public.reject_product(p_product_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required to reject a product' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'a reason is required to reject a product' using errcode = 'invalid_parameter_value';
  end if;

  update public.products
     set status = 'rejected', rejection_reason = p_reason
   where id = p_product_id
     and status = 'pending_review';
  if not found then
    raise exception 'product not pending review' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

grant execute on function public.approve_product(uuid) to authenticated;
grant execute on function public.reject_product(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Role grants: two-person, no self-elevation
-- ---------------------------------------------------------------------------

create table if not exists public.role_grant_requests (
  id                 uuid primary key default gen_random_uuid(),
  target_profile_id  uuid not null references auth.users(id),
  requested_role     text not null,
  requested_by       uuid not null references auth.users(id),
  status             text not null default 'pending' check (status in ('pending','approved','rejected')),
  approved_by        uuid references auth.users(id),
  created_at         timestamptz not null default now(),
  decided_at         timestamptz
);

alter table public.role_grant_requests enable row level security;

create policy role_grant_requests_admin_select
  on public.role_grant_requests for select
  using (private.has_role('super_admin'));

create or replace function public.request_role_grant(
  p_target_profile_id uuid,
  p_requested_role    text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required to request a role grant' using errcode = 'insufficient_privilege';
  end if;
  if p_requested_role not in ('admin','reviewer','finance_reviewer','super_admin') then
    raise exception 'unrecognized role' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.role_grant_requests (target_profile_id, requested_role, requested_by)
  values (p_target_profile_id, p_requested_role, auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.approve_role_grant(
  p_request_id uuid,
  p_approve    boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.role_grant_requests%rowtype;
begin
  if auth.uid() is null or not private.has_role('super_admin') then
    raise exception 'super_admin role required to decide a role grant' using errcode = 'insufficient_privilege';
  end if;

  select * into v_req from public.role_grant_requests where id = p_request_id for update;
  if not found then
    raise exception 'role grant request not found' using errcode = 'no_data_found';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'role grant request already decided' using errcode = 'invalid_parameter_value';
  end if;
  if v_req.requested_by = auth.uid() then
    raise exception 'a role grant cannot be approved by the same user who requested it'
      using errcode = 'insufficient_privilege';
  end if;
  if v_req.target_profile_id = auth.uid() then
    raise exception 'a user cannot approve their own role grant (no self-elevation)'
      using errcode = 'insufficient_privilege';
  end if;

  if not p_approve then
    update public.role_grant_requests
       set status = 'rejected', approved_by = auth.uid(), decided_at = now()
     where id = p_request_id;
    return;
  end if;

  update public.profiles set role = v_req.requested_role where id = v_req.target_profile_id;

  update public.role_grant_requests
     set status = 'approved', approved_by = auth.uid(), decided_at = now()
   where id = p_request_id;
end;
$$;

grant execute on function public.request_role_grant(uuid, text) to authenticated;
grant execute on function public.approve_role_grant(uuid, boolean) to authenticated;

commit;

-- No REVOKE statements are included in this file, per D-6 (staged
-- sequencing: design the replacement functions first, confirm they are in
-- real use, only then narrow service_role's direct grants in a later,
-- separately-approved migration).
