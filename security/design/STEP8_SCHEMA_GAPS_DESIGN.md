# WCOFS — F-08: designs closing the three documented schema gaps

**Status: design and review only. No SQL file created, modified, or executed. No migration created. No original file changed. Nothing run against any database, scratch or Supabase. PATCH_F01 remains separate and unmerged.**

Checksums of all four original frozen files, re-verified immediately before writing this document:

- `database/original/wcofs_combined_001_009.sql`: `a483ec662ab90128e7ff304a2e65b8a002623438026713aad37578d6ee2f59b6`
- `database/original/010_audit_logs.sql`: `637de4a20dff46ed0dd5814fff8fee0c0e1402ec88ae9e7f1edf975543fbabcb`
- `database/original/011_business_functions.sql`: `532aba5a9f9e3084e67d7387db2811b80a44c4aaaac8ad8aa40e0a786eac19fe`
- `database/patches/PATCH_F01_available_balance_holds_UNMERGED.sql`: `228e406f23874669a717385c8f771cf50c914003fdc411b967ecf0c1d7429ca0`

This document addresses the three gaps recorded in `NOT_IMPLEMENTED_YET.md`,
each confirmed against the real, frozen schema text (not reconstructed
from memory) — the exact line numbers below are from
`database/original/wcofs_combined_001_009.sql`.

---

## Evidence the schema itself expected these to exist

Three comments already in the frozen SQL say a later RPC set was intended
and never delivered:

- Line 106–107 (`admin_roles`): `"authenticated: select only. Mutations via service_role (011 RPCs)."`
- Line 241 (`sellers`): `"account_status changes are service_role-only (via 011 RPCs)."`
- Line 453 (`products`): `"status, moderation_* are excluded: only service_role (via 011 RPCs) may set them."`

`database/original/011_business_functions.sql` (the one place those RPCs
would live) has no product-status, seller-account-status, or
admin-role-mutating function at all. This document is that missing design
— not a reinterpretation of the schema, a fulfilment of what its own
comments already say was planned.

---

## Gap 1 — Seller submits a product for review

**Root cause:** `products_seller_insert` requires `status = 'draft'`
literally (line 500); the seller `UPDATE` column grant (line 457–459) is
`(category_id, name, description, base_price_usdt, listing_currency,
listing_amount_minor, stock)` — `status` is not in it. No path exists
from `draft` to `pending_review`.

**Design — `submit_product_for_review(p_product_id uuid) returns void`:**

```
-- proposed, NOT executed
create or replace function public.submit_product_for_review(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seller_id uuid;
  v_status    text;
begin
  select seller_id, status into v_seller_id, v_status
  from public.products
  where id = p_product_id
  for update;

  if v_seller_id is null then
    raise exception 'submit_product_for_review: product not found'
      using errcode = 'no_data_found';
  end if;

  if v_seller_id <> private.my_seller_id() then
    raise exception 'submit_product_for_review: permission denied'
      using errcode = 'insufficient_privilege';
  end if;

  if not private.seller_is_active(v_seller_id) then
    raise exception 'submit_product_for_review: seller account is not active'
      using errcode = 'insufficient_privilege';
  end if;

  if v_status <> 'draft' then
    raise exception 'submit_product_for_review: product is not in draft (status=%)', v_status
      using errcode = 'invalid_parameter_value';
  end if;

  update public.products
  set status = 'pending_review'
  where id = p_product_id;
end;
$$;

revoke execute on function public.submit_product_for_review(uuid) from public, anon;
grant  execute on function public.submit_product_for_review(uuid) to authenticated, service_role;
```

- Ownership and active-seller checks mirror the existing
  `products_seller_update_own` policy exactly (`private.my_seller_id()`,
  `private.seller_is_active()`), reusing the project's existing helper
  functions rather than inventing new logic.
- Only `draft -> pending_review` is allowed by this function; a seller
  can never set `approved`/`rejected`/`archived` themselves, closing the
  gap without widening the seller's privileges beyond "ask for review."
- `archived` (withdrawing a listing) is not covered here since no
  gap/requirement was stated for it — flagged as a separate, smaller
  design if wanted, not assumed in scope.
- No two-person approval needed for this one: it is the seller acting on
  their own product, not a privileged admin action.

**Tests required:** non-owner cannot submit someone else's product;
suspended seller cannot submit; a `pending_review`/`approved`/`rejected`/
`archived` product cannot be re-submitted via this function (only
`draft`); after submission the row is visible to `product_moderator` via
the existing `products_moderator_read` policy with no further changes
needed there.

---

## Gap 2 — Seller application decision

**Root cause:** `reviewer_list_seller_applications(p_status)` is read-only
(line 312–333). No function approves/rejects an application or creates
the matching `sellers` row. `seller_applications` and `sellers` are both
`revoke all ... from anon, authenticated` with only `service_role`
holding `all` (lines 228, 245–246).

**Design — `decide_seller_application(p_application_id uuid, p_decision text, p_reason text default null) returns uuid`:**

```
-- proposed, NOT executed
create or replace function public.decide_seller_application(
  p_application_id uuid,
  p_decision       text,   -- 'approve' | 'reject'
  p_reason         text default null
)
returns uuid  -- the new sellers.id on approval, null on rejection
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.seller_applications%rowtype;
  v_seller_id uuid;
begin
  if not private.has_role('seller_reviewer') then
    raise exception 'decide_seller_application: permission denied'
      using errcode = 'insufficient_privilege';
  end if;

  if p_decision not in ('approve', 'reject') then
    raise exception 'decide_seller_application: p_decision must be approve or reject'
      using errcode = 'invalid_parameter_value';
  end if;

  select * into v_app
  from public.seller_applications
  where id = p_application_id
  for update;

  if v_app.id is null then
    raise exception 'decide_seller_application: application not found'
      using errcode = 'no_data_found';
  end if;

  if v_app.status not in ('submitted', 'under_review') then
    raise exception 'decide_seller_application: application is not open (status=%)', v_app.status
      using errcode = 'invalid_parameter_value';
  end if;

  if p_decision = 'reject' and (p_reason is null or btrim(p_reason) = '') then
    raise exception 'decide_seller_application: a reason is required to reject'
      using errcode = 'not_null_violation';
  end if;

  if p_decision = 'approve' then
    -- OPEN QUESTION (see below): what happens if this applicant already
    -- has a sellers row (re-application after a prior approval)? This
    -- draft assumes it cannot happen because of the "one open
    -- application" unique index plus sellers.user_id being unique, and
    -- deliberately lets the insert's own unique-violation surface rather
    -- than silently overwriting an existing seller — the caller sees a
    -- clear constraint-violation error in that edge case instead of
    -- silent data loss.
    insert into public.sellers (user_id, application_id, shop_name, country_code)
    values (v_app.applicant_id, v_app.id, v_app.shop_name, v_app.country_code)
    returning id into v_seller_id;

    update public.seller_applications
    set status = 'approved', decided_by = auth.uid(), decided_at = now(),
        decision_reason = p_reason
    where id = p_application_id;
  else
    update public.seller_applications
    set status = 'rejected', decided_by = auth.uid(), decided_at = now(),
        decision_reason = p_reason
    where id = p_application_id;
  end if;

  return v_seller_id;
end;
$$;

revoke execute on function public.decide_seller_application(uuid, text, text) from public, anon, authenticated;
grant  execute on function public.decide_seller_application(uuid, text, text) to service_role;
-- Reviewers call it the same way reviewer_list_seller_applications works:
-- SECURITY DEFINER checks private.has_role('seller_reviewer') internally,
-- so EXECUTE can safely also be granted to `authenticated` instead of
-- forcing a service_role indirection — matching the existing project
-- convention (review_withdrawal is `authenticated`-granted and gates
-- internally the same way). Listed as service_role above defensively;
-- recommend `authenticated` to match review_withdrawal's own pattern,
-- flagged as an open choice for whoever implements this.
```

- **Open question, not assumed:** should application approval/rejection
  require two-person approval, the way role grants and ledger
  adjustments do (D-1/D-5 in `STEP3_F02_SERVICE_ROLE_DESIGN_v2.md`)? The
  existing `review_withdrawal` function (already live, frozen) is a
  **single** `finance_reviewer`'s decision, not two-person — this design
  follows that existing precedent (single `seller_reviewer` decides,
  same shape as `review_withdrawal`'s `approve/reject/complete`), since
  the project has no stated two-person requirement for this specific
  decision. If two-person approval is wanted here too, it would need a
  `seller_application_decisions` request/approve pair mirroring D-1/D-5
  exactly — not built here because that would be inventing a business
  rule the project hasn't stated.
- **Does not** touch `kyb_reference` (server/KYB-provider-set only, per
  the schema's own comment at line 181–182) — this function only reads
  it implicitly via `select *` and never writes it.

**Tests required:** non-reviewer cannot call; an application not in
`submitted`/`under_review` cannot be decided again (no double-decision);
rejection without a reason fails; approval creates exactly one `sellers`
row with `application_id` pointing back correctly; a second approval
attempt on an already-approved application fails cleanly (status guard),
not with a confusing unique-violation.

---

## Gap 3 — Admin role grant/revoke, two-person approval

**Already designed, re-confirmed against the real schema, not re-derived:**
`security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md`'s **D-5** section
already proposes exactly this — `role_grant_requests` table +
`request_role_grant(user_id, role)` / `approve_role_grant(request_id)`,
two-person (approver ≠ requester), no self-naming. At the time D-5 was
written it carried a caveat that it was drafted before the real schema
was confirmed; this section is that confirmation:

- `admin_roles(user_id, role, granted_by, granted_at)` (line 94–102) —
  matches D-5's use of `user_id`/`role` exactly; D-5 does **not** use any
  invented column name.
- The role allowlist D-5 calls "to be reconfirmed" is, read directly:
  `'super_admin', 'seller_reviewer', 'product_moderator',
  'finance_reviewer', 'support'` (line 96–98) — a `role_grant_requests`
  table should repeat this exact `check` constraint.
- `private.has_role(p_role)` (line 117–130) is the existing helper D-5
  already said it would reuse for the "caller must hold `super_admin`"
  checks — confirmed it exists and does what D-5 assumed.

**Design, restated here for completeness with the confirmed real column names:**

```
-- proposed, NOT executed
create table public.role_grant_requests (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id),
  role          text not null check (role in (
                  'super_admin', 'seller_reviewer', 'product_moderator',
                  'finance_reviewer', 'support')),
  requested_by  uuid not null references auth.users (id),
  requested_at  timestamptz not null default now(),
  status        text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected')),
  approved_by   uuid references auth.users (id),
  decided_at    timestamptz,
  note          text
);

create or replace function public.request_role_grant(p_user_id uuid, p_role text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if not private.has_role('super_admin') then
    raise exception 'request_role_grant: permission denied' using errcode = 'insufficient_privilege';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'request_role_grant: cannot request a grant for yourself'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.role_grant_requests (user_id, role, requested_by)
  values (p_user_id, p_role, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.approve_role_grant(p_request_id uuid, p_decision text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_req public.role_grant_requests%rowtype;
begin
  if not private.has_role('super_admin') then
    raise exception 'approve_role_grant: permission denied' using errcode = 'insufficient_privilege';
  end if;
  if p_decision not in ('approve', 'reject') then
    raise exception 'approve_role_grant: p_decision must be approve or reject'
      using errcode = 'invalid_parameter_value';
  end if;

  select * into v_req from public.role_grant_requests where id = p_request_id for update;
  if v_req.id is null then
    raise exception 'approve_role_grant: request not found' using errcode = 'no_data_found';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'approve_role_grant: request already decided (status=%)', v_req.status
      using errcode = 'invalid_parameter_value';
  end if;
  if v_req.requested_by = auth.uid() then
    raise exception 'approve_role_grant: the requester cannot also approve'
      using errcode = 'insufficient_privilege';
  end if;

  if p_decision = 'approve' then
    insert into public.admin_roles (user_id, role, granted_by)
    values (v_req.user_id, v_req.role, auth.uid())
    on conflict (user_id, role) do nothing;
  end if;

  update public.role_grant_requests
  set status = case p_decision when 'approve' then 'approved' else 'rejected' end,
      approved_by = auth.uid(), decided_at = now(), note = p_note
  where id = p_request_id;
end;
$$;

revoke execute on function public.request_role_grant(uuid, text) from public, anon;
revoke execute on function public.approve_role_grant(uuid, text, text) from public, anon;
grant  execute on function public.request_role_grant(uuid, text) to authenticated, service_role;
grant  execute on function public.approve_role_grant(uuid, text, text) to authenticated, service_role;

alter table public.role_grant_requests enable row level security;
revoke all on public.role_grant_requests from anon, authenticated;
grant select on public.role_grant_requests to authenticated; -- RLS still restricts rows
grant all on public.role_grant_requests to service_role;

create policy role_grant_requests_select on public.role_grant_requests
  for select to authenticated
  using (private.has_role('super_admin'));
```

- Revoke, not just grant: no `revoke_role` design exists yet in D-5 or
  here — flagged as a real remaining gap even after this design is
  implemented, since the three gaps named by the project owner only
  mention "grant/revoke" together; a symmetrical
  `request_role_revoke`/`approve_role_revoke` pair (same two-person
  shape, deleting the `admin_roles` row instead of inserting it) would
  be a direct, small extension of this design, not built out in full
  here to avoid speculative scope beyond what was asked.

**Tests required:** identical to D-5's list (non-super_admin cannot
request; requester cannot approve their own request; a role outside the
allowlist is rejected at the constraint level; a super_admin cannot
request a grant naming themselves; the resulting `admin_roles` row only
appears after an approved request).

---

## What this document does NOT do

No SQL file created or changed. No migration created. No table, function,
trigger, or grant applied to any database, scratch or Supabase. This is a
design for the project owner to review and separately authorize before
any of it is written as an actual, executed migration.
