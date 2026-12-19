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

## 1. No way to move a product out of `draft`

`products_seller_insert` requires `status = 'draft'` literally, and the
seller's `UPDATE` column grant is `(category_id, name, description,
base_price_usdt, listing_currency, listing_amount_minor, stock)` —
`status` is not in it. `product_moderator` only has a *read* policy
(`products_moderator_read`). Net effect: **with the functions and grants
that exist today, no one — not the seller, not a moderator — can move a
product from `draft` to `pending_review` to `approved`.** A product can
only ever be created and left in `draft`.

What this app does about it: creates real `draft` products
(`lib/api/products.ts`), and the seller UI says plainly that submission
for review isn't possible yet — it does not add an UPDATE call that
would just fail, and it does not invent a new RPC name.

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

What this app does about it: the admin "Seller applications" page lists
real pending applications (read-only) and says plainly that approving
one isn't wired to anything, rather than a button that fails.

## 3. No role-grant/revoke function

`admin_roles` is `revoke all ... from anon, authenticated` /
`grant all ... to service_role` only. A signed-in user can read their own
rows (or, if `super_admin`, everyone's), but there is no RPC to add or
remove a role. The design-level proposal for a two-person-approval
version of this (`request_role_grant`/`approve_role_grant`) exists in an
earlier design document, but it was drafted against invented
column/table names from an earlier, uncorrected pass of this app — it
needs to be re-checked against the real schema before it's implemented,
and no SQL for it has been written this round either way.

What this app does about it: the admin "Users" page lists current
`admin_roles` rows (super_admin only, matching the real RLS) and says
plainly that granting/revoking isn't wired to anything yet.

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
