# WCOFS marketplace — application build status

This file is the honest status report for the application code in this
repository, built on top of the frozen SQL/security documents in
`database/original/`, `database/patches/`, `security/`, `reports/`. Written
to be read on its own, including on a phone.

## Schema-correctness correction (read this first)

An earlier build stage invented plausible-but-wrong column/table/RPC names
instead of reading the frozen SQL directly (`sellers.business_name`,
`sellers.status`, `products.title`/`price`, `profiles.role`,
`seller_balances.available_balance`, `approve_product`, `suspend_seller`,
`request_role_grant`, and others — none of these exist). This was caught
by the build itself while wiring up the EIP-55 withdrawal worker, not
reported by the project owner. Every type, API call, page, and component
was rewritten against the actual schema, read directly from
`database/original/wcofs_combined_001_009.sql` and
`database/original/011_business_functions.sql` — see `lib/types/database.ts`
for the corrected types, with the real column/RPC names documented inline.
`NOT_IMPLEMENTED_YET.md` lists the three genuine gaps this surfaced in the
frozen schema itself (not invented workarounds).

Two draft SQL migrations created earlier in this project
(`database/migrations/012_f02_service_role_hardening.sql`,
`013_f04_audit_hardening.sql`) were created without authorization and have
been deleted per explicit instruction. No SQL migration has been written,
modified, executed, or tested by this codebase — only the five original,
frozen SQL files remain, byte-identical to when they were uploaded (see
"Integrity" below).

## What exists now

A Next.js 14 (App Router) + TypeScript + Tailwind application, implementing
real pages and real logic against the actual frozen WCOFS schema and
business functions — not a mockup:

- **Buyer**: registration (`app/register`), login (`app/login`, Supabase
  Auth), browsing (`/shop`, `/product/[id]`, approved products only), a
  client-side cart (`lib/cart.tsx`), checkout that calls the real
  `place_order` RPC with a buyer-chosen display currency
  (`components/CheckoutClient.tsx`), order history (`/account/orders`).
- **Seller**: apply to sell (`/seller/apply`, inserts a real
  `seller_applications` row with exactly the columns the insert grant
  allows), a dashboard that reflects the real `sellers`/`seller_applications`
  status, product listing (new products always start as `draft` — the
  schema itself has no RPC for a seller to submit one for review; see
  "Known gaps"), orders (via the real `seller_order_lines` RPC — sellers
  have no direct SELECT on `order_items`), payouts (balance via the real
  `seller_balances` view — `available_usdt`/`pending_usdt`/`total_usdt` —
  ledger history, and a real `request_withdrawal` call with the EIP-55
  checksum worker run first for BEP20/ERC20 addresses).
- **Admin/staff**: dashboard with real counts against the real status
  enums; seller-application review, product-moderation, and admin-roles
  pages are **read-only**, because the frozen schema itself grants no
  write path for any of them (see "Known gaps") — rather than inventing
  one, these pages say so plainly; withdrawal review via the real
  `review_withdrawal` RPC (`approve`/`reject`/`complete`, with the note
  and completion-reference requirements the database itself enforces).
- **EIP-55 checksum worker** (`lib/eip55.ts`): a from-scratch,
  dependency-free Keccak-256 + EIP-55 implementation (no external crypto
  library). Verified against the official EIP-55 specification's 8 test
  vectors and published keccak256("")/keccak256("abc") test vectors by
  running the actual TypeScript file directly with `node
  --experimental-strip-types` — not assumed correct. Wired into
  `lib/api/sellers.ts:requestWithdrawal()`, which runs it for BEP20/ERC20
  destination addresses before ever calling the database, per the frozen
  SQL's own comment that "the server-side caller MUST verify EIP-55 before
  calling" (Postgres has no Keccak-256).
- **Backend**: a typed API layer (`lib/api/*.ts`, `lib/types/database.ts`)
  matching the real SQL table/column/RPC names and grants exactly; route
  handlers for withdrawal request/review and order placement
  (`app/api/**/route.ts`) so client components never import server-only
  Supabase code directly; Supabase client/server factories
  (`lib/supabase/*.ts`); route middleware (`middleware.ts`) requiring
  sign-in for `/account`, `/seller/dashboard`, `/admin`.
- **Branding**: Tailwind theme (`tailwind.config.ts`) built around
  `#1455A0`.

## Known gaps in the frozen schema (not bugs in this app)

Confirmed by reading the real SQL directly, documented in full in
`NOT_IMPLEMENTED_YET.md`:

1. A seller can insert a product only as `status = 'draft'`
   (`products_seller_insert` policy) and the seller UPDATE grant doesn't
   include `status` — there is no RPC to move a draft to `pending_review`.
2. `reviewer_list_seller_applications()` can read seller applications, but
   there is no RPC to approve/reject one.
3. `admin_roles` is service_role-only with no RPC to grant or revoke a role.

The admin UI reflects these honestly (read-only views with an explanation)
rather than calling invented functions that would 404 against a real
database.

## What cannot function yet

- **Everything that touches the database** needs a real Supabase
  connection. `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  are unset (see `.env.example`); the project's reference/URL are recorded
  in `database/SUPABASE_PROJECT.md` for when the owner authorizes
  connecting. Until then, `<SupabaseGate>` shows an honest "not connected"
  state (see `/status`).
- **Payments**: `place_order` creates a real `pending_payment` order;
  `apply_payment()`/`apply_refund()` are service_role-only, meant for a
  payment-provider webhook, and no provider has been chosen or integrated.
- **PATCH_F01**: still unmerged, by instruction. Seller balances can still
  be wrong in the specific concurrent-withdrawal race it fixes.
- The three schema gaps above (product submit-for-review, seller
  application decisions, admin role grants).

## Build verification

Run in this environment (Node v22.23.5, `npm` 10.9.9):

- `npm install` — succeeded. `@supabase/ssr` was bumped from the
  originally-pinned `^0.5.2` to `^0.12.7`: the old version's type
  definitions reference a subpath that no longer exists in the installed
  `@supabase/supabase-js@2.120.1` (resolved by the `^2.47.10` range),
  breaking the typed client's generics in a way that silently resolved
  every table/RPC to `never` with no visible error — confirmed by a
  step-by-step isolated reproduction before concluding it was the cause.
  `next` was bumped from the originally-pinned `14.2.18` (flagged
  `npm audit` critical) to the latest `14.2.x` patch, `14.2.35`. `npm
  audit` still lists advisories against the `14.2.x` line as a whole (not
  all are relevant to features this app uses — many concern Image
  Optimization with AVIF/SVG, i18n middleware, and custom servers, none of
  which this app uses); a major-version upgrade to Next 15/16 would close
  more of them but is a deliberate, separate decision given the scope of
  change, not made here without being asked.
- `npx tsc --noEmit` — **0 errors.** Getting here required fixing a real,
  confirmed TypeScript/library interaction, not just adding `any`: every
  `interface` used for a Row/Insert/Update/Args shape in
  `lib/types/database.ts` was silently resolving to `never` under this
  project's `strictNullChecks`, because `@supabase/postgrest-js@2.x`
  requires each shape to structurally satisfy `Record<string, unknown>`,
  and a declared `interface` (unlike a `type` alias) doesn't get
  TypeScript's implicit index signature for that check. Isolated with a
  minimal reproduction before converting every type in that file from
  `interface` to `type`. Also fixed: two `noUncheckedIndexedAccess`
  findings in `lib/eip55.ts` (compound-assignment on array elements TS
  can't statically prove are defined — they always are, for a freshly
  allocated `Uint8Array`), and the `request_withdrawal` RPC
  `Functions.Args` type parameters narrowed to match each real call site.
- `npm run build` — **succeeded**, all 30 routes compiled, typechecked,
  and generated. Getting here surfaced and fixed two real runtime bugs,
  not configuration tweaks:
  1. `lib/supabase/client.ts` had a `"use client"` directive at the top
     of the file. Because `isSupabaseConfigured()` from that file is
     imported by many Server Components (`Header`, most `app/**/page.tsx`
     files) purely as a plain boolean check, Next.js treated every export
     of the file — including that pure function — as a client-reference
     needing a server-side proxy. Calling it from a Server Component then
     crashed at prerender time with `TypeError: (0, x.jv) is not a
     function` (confirmed by inspecting the built chunk: the import had
     resolved to a `createProxy(...)` marker object, not a callable
     function). Fixed by removing the directive from this shared utility
     file — every current call site of the actually-browser-only
     `getBrowserSupabase()` already lives inside a file with its own
     `"use client"` directive, which is what correctly establishes a
     client boundary in the App Router.
  2. `components/WithdrawalReviewRow.tsx` (a `"use client"` component)
     imported `reviewWithdrawal` directly from `lib/api/sellers.ts`,
     which pulls in `lib/supabase/server.ts` (`import "server-only"` +
     `next/headers`) — not importable from a Client Component. Fixed the
     same way the withdrawal-request flow already worked: added
     `app/api/withdrawals/review/route.ts`, and the component now POSTs
     to it instead of importing server code directly.
  3. `/login` used `useSearchParams()` without a `<Suspense>` boundary,
     which Next 14's static export requires. Split the page into an outer
     component and an inner `LoginForm` wrapped in `<Suspense>`.
- `npx next lint` — not run: this repo has no ESLint config yet, and
  `next lint`'s first-run setup is interactive (prompts for a config
  choice), which can't be driven non-interactively here. `tsc --noEmit`
  and a full production build are a meaningfully strong correctness check
  on their own; linting is a reasonable next addition but wasn't set up
  unprompted.

## Integrity

Re-verified at the end of this stage — all four frozen files are
byte-identical to the versions originally uploaded:

- `database/original/wcofs_combined_001_009.sql`:
  `a483ec662ab90128e7ff304a2e65b8a002623438026713aad37578d6ee2f59b6`
- `database/original/010_audit_logs.sql`:
  `637de4a20dff46ed0dd5814fff8fee0c0e1402ec88ae9e7f1edf975543fbabcb`
- `database/original/011_business_functions.sql`:
  `532aba5a9f9e3084e67d7387db2811b80a44c4aaaac8ad8aa40e0a786eac19fe`
- `database/patches/PATCH_F01_available_balance_holds_UNMERGED.sql`:
  `228e406f23874669a717385c8f771cf50c914003fdc411b967ecf0c1d7429ca0`

No SQL migration has been written, modified, executed, or tested. Supabase
has not been connected to, inspected, or had anything executed against it.
Nothing has been deployed; no paid services have been used.

## Explicitly not done yet

- The three schema gaps (see "Known gaps") — closing them needs new,
  explicitly-authorized SQL, which this stage does not do.
- A payment provider integration.
- No automated tests for the frontend/API layer (the existing SQL test
  suite covers the database layer only).
- No image/media upload for product listings.
- No CI, no deployment config.
- ESLint is not configured (see "Build verification").
