# WCOFS — F-02: service_role direct-write risk — design & security review

**Status: design and review only. No SQL written. No migration created. No original file changed. Nothing run against any database, scratch or Supabase. PATCH_F01 remains separate and unmerged.**

Continues the remediation order from `REMEDIATION_PLAN.md` (F-04 design/spec done and pending your separate SQL approval; this is F-02, next in the recommended sequence) under the same step-by-step, review-before-SQL pattern used for F-01 and F-04 in this conversation.

## 1. Root cause (restated precisely, from the confirmed probes in `tests/03_probes.sql`)
`wcofs_combined_001_009.sql` v4 ends nearly every table's grant block with `grant all on <table> to service_role`, and `service_role` also carries `BYPASSRLS` (set in the Supabase-equivalent role setup). No function boundary stands between the service key and the raw tables for most operations. Confirmed ALLOWED by direct table write, with no application logic involved: minting a ledger `adjustment`, inserting a fake `sale_gross`, forging a "live" exchange rate, marking an order `paid` with no payment, inserting a `payments` row directly, verifying a payout account or writing its `vault_secret_id` directly, re-pointing a payout account to a different country's method (the `payout_accounts_validate` check trigger is BEFORE INSERT only, so UPDATE bypasses it), re-pointing a seller's `user_id`, approving a product directly, and granting `super_admin`.

## 2. Safest practical solution — staged, reversible at every stage
**Stage A — inventory (no schema change).** Before any REVOKE, confirm which of these direct-write paths your actual backend code (not yet shown to me) currently relies on. A REVOKE issued blind could break a legitimate job. This stage is pure reading/documentation.

**Stage B — close add-on guards (additive only, no REVOKE yet).**
- Extend `payout_accounts_validate` to also fire `BEFORE UPDATE`, not only `BEFORE INSERT`, so the country/ownership/verification rules it already enforces on insert also apply to a later change.
- Add an immutability guard on `sellers.user_id` and `sellers.application_id` (same pattern as the existing `orders`/`payments` immutable-fields guards).
- Add a guard on `products` so `seller_id` cannot change after creation.
- Add a guard on `orders` so `status` cannot become `paid` unless a `succeeded` payment with matching `order_id` already exists in `payments`.
These are pure defensive triggers: they change what is *allowed*, not who is allowed to attempt it, so they reduce risk even before any REVOKE and cannot break a legitimate caller that was already following the rules.

**Stage C — narrow functions for the legitimate admin actions** (so Stage D's REVOKEs have something to land on):
- `record_exchange_rate(currency, units_per_usdt, source, fetched_at, valid_until)` — SECURITY DEFINER, validates `units_per_usdt > 0`, a plausible bounds check (needs your input on what "plausible" means per currency — not assumed here), `source` against an allowlist, writes the row, and (once F-04 is implemented and approved) is covered by its audit trigger same as any insert.
- `post_ledger_adjustment(seller_id, amount_usdt, memo)` — SECURITY DEFINER, requires non-null memo, requires caller role (your decision needed: which role — see Decisions below), writes one `adjustment` row.
- `admin_set_payout_account_verified(account_id, verified)`, `admin_suspend_seller(seller_id, reason)`, `admin_approve_product / admin_reject_product`, `admin_grant_role(user_id, role)` — each SECURITY DEFINER, each requiring an appropriate role and writing an audit-visible action.
Each function is small, single-purpose, and independently testable — not one large "admin API" function.

**Stage D — REVOKE, one table at a time, re-testing after each.** Revoke `INSERT`/`UPDATE`/`DELETE` on `ledger_entries`, `exchange_rate_snapshots`, `payments`, `order_items`, `fx_quotes`, `withdrawal_*` from `service_role`, keeping `SELECT`. The existing SECURITY DEFINER money functions (`apply_payment`, `apply_refund`, `request_withdrawal`, `review_withdrawal`, `place_order`, `expire_unpaid_orders`) run as their owner, not as the caller's role, so they are unaffected by revoking `service_role`'s own table grants — this is the same mechanism already relied upon for `authenticated` today (it has no table grants either, yet all its legitimate actions work through functions). Tables where the direct-write risk is lower impact or where Stage C's replacement function doesn't exist yet (`sellers`, `products`, `platform_settings`, `admin_roles`) stay on `grant all` until Stage C supplies their replacement functions — I am not proposing to revoke access that has no function to replace it, since that would simply break the backend with no path forward.

## 3. Tables and functions involved
| Table | Current risk (confirmed) | Stage B guard | Stage C function | Stage D revoke |
|---|---|---|---|---|
| `ledger_entries` | mint/forge credit, no record | — (guard already exists for negative balance via `ledger_hold_guard`; gap is INSERT auditing, tracked under F-04) | `post_ledger_adjustment` | Yes |
| `exchange_rate_snapshots` | forge a live rate | — | `record_exchange_rate` | Yes |
| `payments` | insert a payment with no provider event | — | n/a (should only ever be written by `apply_payment`) | Yes |
| `orders` | direct `paid` with no payment | New: "paid requires a succeeded payment" guard | n/a (should only ever be written by `apply_payment`/`place_order`) | Partial — only the status transition needs closing; full revoke would also block `apply_payment`'s own writes, since that function already runs as owner regardless, so a full revoke is safe once confirmed |
| `seller_payout_accounts` | verify/route/move directly | New: validate-on-UPDATE guard | `admin_set_payout_account_verified` | Needs your decision — see below |
| `sellers` | `user_id` hijack, no-application insert | New: immutable `user_id`/`application_id` guard | `admin_suspend_seller`, seller approval function | Not yet — no replacement for every legitimate seller-table write (e.g. seller self-service fields) |
| `products` | direct approval, seller move | New: immutable `seller_id` guard | `admin_approve_product`/`admin_reject_product` | Not yet — same reason |
| `platform_settings` | fee bypass via direct UPDATE | — (`update_platform_settings` RPC already exists and is the intended path) | Already exists | Not yet — needs inventory (Stage A) to confirm nothing else legitimately writes this table directly |
| `admin_roles` | grant super_admin | — | `admin_grant_role` | Not yet — same reason |

## 4. Security and business impact
- **Security:** removes the single-key, no-trace path to minting money, forging prices, or escalating privilege. After Stage D, a leaked `service_role` key can still call the narrow functions, but each of those validates its inputs and (once F-04 lands) is audited — a materially smaller blast radius than today's "any table, anything."
- **Business:** every admin action that today is "just run a SQL statement" becomes "call a function." This is a real cost to building the admin backend (it has to call these functions instead of writing ad hoc queries), but it is the same cost any correctly-designed system pays, and it is cheaper to pay now (before a frontend exists) than after.

## 5. Tests required (to be run only on the disposable scratch cluster, same pattern as `tests/03_probes.sql` and `tests/01_functional.sql`)
- Each currently-ALLOWED probe in the table above flips to BLOCKED after its Stage D revoke, re-run individually after each table's revoke (not all at once), so a regression is traceable to one change.
- Each new Stage C function: rejects missing/invalid inputs (non-positive rate, empty memo, wrong role), succeeds for a valid caller, and (once F-04's audit trigger exists) produces exactly one audit row.
- Full regression: 183 functional checks and 21×3 concurrency checks re-run after each stage, exactly as done for PATCH_F01, with results saved and compared — no stage is called done without a clean re-run.
- A "legitimate backend still works" smoke test for every currently-known legitimate use of each revoked table (this depends on Stage A's inventory, which depends on seeing your backend code — not yet available to me).

## 6. Risks and limitations
- **I have not seen your backend code.** Stage A's inventory cannot be completed without it (or without you confirming no backend code exists yet, in which case Stage D can proceed more freely since there is nothing yet to break).
- Revoking table access the backend secretly depends on would be a self-inflicted outage; this is why Stage D is table-by-table with a re-test gate, not a single blanket REVOKE.
- This is scratch-cluster testable for whether the SQL *logic* is correct, but not for whether a real Supabase service key, PostgREST, or an Edge Function actually behaves the same way — per the standing limitation already noted in every prior report. Real verification needs your Supabase project, and per your instruction just now, nothing will be connected, inspected, or changed there without your separate, explicit approval at that time.

## Decisions I need from you (carried over/refined from `REMEDIATION_PLAN.md` D-1/D-2, now itemized per table)
- **Ledger adjustments:** who may call `post_ledger_adjustment` — which admin role, and do you want two-person approval before implementation?
- **Payout account verification:** is this fully automatic (e.g., a provider confirms ownership) or does a human admin click "verify" — determines whether `admin_set_payout_account_verified` needs a role check alone or also an evidence/reference field.
- **Seller suspension / product moderation / role grants:** confirm these admin workflows should exist as I've sketched them, or tell me the actual rules (e.g., can a suspended seller's existing orders still be fulfilled?).
- **`platform_settings`/`admin_roles`/`sellers`/`products` revokes (Stage D for these four):** held pending Stage A's backend inventory. Tell me if no backend code exists yet — if so, I can propose completing Stage C+D for these four without an inventory gate, since there is nothing running today to break.

## What I have NOT done
No SQL file created or changed, no migration created, no trigger/function/revoke actually run anywhere, no assumption made on any "Decisions I need from you" item above, PATCH_F01 still separate and unmerged (checksums re-verified immediately before writing this document), nothing connected to or inspected on Supabase.
