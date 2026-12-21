# Real gaps found in the frozen SQL (not introduced by this app)

While building the frontend against the actual schema (by reading
`database/original/wcofs_combined_001_009.sql` and
`database/original/011_business_functions.sql` directly, column by
column — see the correction note in README_APP.md), three gaps turned
up that are **pre-existing in the frozen SQL itself**, not something
this session's app code works around or hides. No SQL has been written
or executed to address them, per the owner's explicit instruction not to
create, modify, execute or test any SQL migrations this round. They are
recorded here so the UI's honesty about them is traceable to something
concrete.

**Update (this stage):** all three gaps below now have a reviewed,
schema-correct design (`security/design/STEP8_SCHEMA_GAPS_DESIGN.md`,
plus the pre-existing D-4/D-5 designs in
`security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md`) and a built UI
that calls the proposed functions by name. **No SQL has been created,
modified or executed for any of them** — every call below is expected
to fail (cleanly, with an honest "needs database changes that haven't
been authorized yet" message; see `lib/api/proposed-rpc.ts`) until a
human reviews the design doc and an explicitly authorized migration
implements it for real. This is "designed + UI built, pending SQL
authorization," not "nothing built."

## 1. No way to move a product out of `draft`

`products_seller_insert` requires `status = 'draft'` literally, and the
seller's `UPDATE` column grant is `(category_id, name, description,
base_price_usdt, listing_currency, listing_amount_minor, stock)` —
`status` is not in it. `product_moderator` only has a *read* policy
(`products_moderator_read`). Net effect: **with the functions and grants
that exist today, no one — not the seller, not a moderator — can move a
product from `draft` to `pending_review` to `approved`.** A product can
only ever be created and left in `draft`.

Design: `submit_product_for_review(p_product_id)` in
`security/design/STEP8_SCHEMA_GAPS_DESIGN.md` (Gap 1), plus the existing
`approve_product`/`reject_product` design (D-4) in
`STEP3_F02_SERVICE_ROLE_DESIGN_v2.md`.

What this app does about it: a "Submit for review" button on
`app/seller/products/page.tsx` for `draft`-status products
(`lib/api/products.ts:submitProductForReview`), and Approve/Reject
actions on `components/ProductModerationRow.tsx`
(`lib/api/admin.ts:decideProduct`) — both call the proposed, not-yet-real
RPCs via `lib/api/proposed-rpc.ts` and surface the "not authorized yet"
message rather than a raw SQL error.

## 2. No decision function for seller applications

`reviewer_list_seller_applications(p_status)` lets a `seller_reviewer` or
`super_admin` **read** full application rows (including the internal
columns). There is no corresponding function to approve or reject one,
and no function that creates the matching `sellers` row from an approved
application. `seller_applications` and `sellers` are both
`revoke all ... from anon, authenticated` with only `service_role`
holding `all` — so this is designed to be handled outside the app's
RLS-safe RPC surface for now (an internal/manual process, or a future
designed-and-approved RPC), not a client-callable action.

Design: `decide_seller_application(p_application_id, p_decision,
p_reason)` in `STEP8_SCHEMA_GAPS_DESIGN.md` (Gap 2). That document flags
an **open, unresolved question**: whether this decision should require
two-person approval like role grants — it currently follows the
single-reviewer precedent of the real, live `review_withdrawal` RPC
rather than inventing a two-person requirement nobody asked for.

What this app does about it: Approve/Reject actions on
`components/SellerModerationRow.tsx`
(`lib/api/admin.ts:decideSellerApplication`), calling the proposed RPC
and surfacing the "not authorized yet" message rather than a raw error.

## 3. No role-grant/revoke function

`admin_roles` is `revoke all ... from anon, authenticated` /
`grant all ... to service_role` only. A signed-in user can read their own
rows (or, if `super_admin`, everyone's), but there is no RPC to add or
remove a role.

Design: the two-person `request_role_grant`/`approve_role_grant` +
`role_grant_requests` design (D-5 in
`STEP3_F02_SERVICE_ROLE_DESIGN_v2.md`), re-confirmed against the real
schema's column names (`admin_roles(user_id, role, granted_by,
granted_at)`) in `STEP8_SCHEMA_GAPS_DESIGN.md` (Gap 3). **Revoke** has no
design yet even after this — only grant.

What this app does about it: the admin "Users" page
(`app/admin/users/page.tsx`) still lists current `admin_roles` rows
read-only, and adds a request form + pending-approval queue
(`components/RoleGrantRequestPanel.tsx`,
`lib/api/admin.ts:requestRoleGrant/approveRoleGrant/listRoleGrantRequests`)
that calls the proposed RPCs/table and surfaces the "not authorized yet"
message rather than a raw error.

## Why this is being surfaced now

An earlier stage of this app invented plausible-sounding column and
table names (`sellers.business_name`, `sellers.status` with
pending/active/suspended/rejected, `products.title`/`price`/
`currency_code`, etc.) instead of reading the real frozen SQL first.
That was a mistake, corrected this round by reading
`database/original/*` directly and rewriting the type definitions
(`lib/types/database.ts`), the API layer (`lib/api/*.ts`), and the pages
that depended on them. The three gaps above are genuinely in the real
schema — they were not introduced by, and are not hidden by, that
correction.
