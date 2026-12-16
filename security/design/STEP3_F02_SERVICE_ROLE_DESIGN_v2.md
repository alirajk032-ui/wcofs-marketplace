# WCOFS — F-02: service_role direct-write risk — design v2 (incorporates D-1 through D-6)

**Status: design and review only. Supersedes `STEP3_F02_SERVICE_ROLE_DESIGN.md` (v1, kept unchanged alongside this file, not overwritten). No SQL written. No migration created. No original file changed. Nothing run against any database, scratch or Supabase. PATCH_F01 remains separate and unmerged.**

Checksums of all original SQL files and the patch, re-verified immediately before writing this document, are unchanged from every prior report.

---

## D-1: Ledger adjustments — request-and-approval workflow (not a one-step function)

**Root cause (unchanged from v1):** `ledger_entries` has `grant all ... to service_role`; any direct INSERT of an `adjustment` row moves money with no accountability trail and, per your decision, must never be a single-step operation even through a function.

**Design:**
- New table `ledger_adjustment_requests`: `id, seller_id, amount_usdt, reason (not null), requested_by (not null, must hold super_admin), requested_at, status ('pending'|'approved'|'rejected'|'applied'), approved_by, approved_at, applied_at`.
- `request_ledger_adjustment(seller_id, amount_usdt, reason)` — SECURITY DEFINER, requires caller to hold `super_admin`, inserts a `pending` row. Does **not** touch `ledger_entries`.
- `approve_ledger_adjustment(request_id, decision, note)` — SECURITY DEFINER, requires caller to hold `super_admin`, and **rejects if `approved_by` would equal `requested_by`** (the two-person rule, enforced in the function body, not left to UI discipline). On `approve`, it is this function — not a separate step — that performs the actual `ledger_entries` INSERT, inside the same transaction as marking the request `approved`/`applied`, so there is no window where a request is "approved" but unposted, and no separate privileged call exists that could post without an approved request behind it.
- No function exists that posts a `ledger_entries` adjustment directly from a bare amount+memo; the only path to an `adjustment` row is through an approved request. This directly satisfies "do not create an unrestricted one-step function."
- `ledger_adjustment_requests` gets the standard audit trigger (F-04 pattern) and standard immutability guard (insert/approve only, no update of `amount_usdt` or `reason` after creation).

**Tables/functions:** new table `ledger_adjustment_requests`; new functions `request_ledger_adjustment`, `approve_ledger_adjustment`; `ledger_entries` INSERT privilege eventually revoked from `service_role` once this is the only path (Stage D, see below) — not yet, per D-6.

**Impact:** a compromised `service_role` key alone can no longer move money; it would additionally need `super_admin` on two distinct user accounts. Business cost: a manual adjustment now takes two admins and a recorded reason, which is the explicit design goal, not a side effect.

**Tests required:** requester cannot approve own request (expect reject); a non-super_admin cannot call either function; an approved request posts exactly one `ledger_entries` row with the requested amount and `source` tagged to this workflow; a rejected request posts nothing; double-approval of the same request is rejected (idempotency); full audit trail exists for request, approval/rejection, and the resulting ledger row (F-04).

**Risks:** two-person approval assumes at least two distinct super_admin accounts exist in practice — if your org has only one super_admin today, this feature is unusable until a second is provisioned; that is a business/staffing fact I cannot assume.

---

## D-2: Payout verification — evidence-backed, never a bare boolean

**Root cause:** `seller_payout_accounts.is_verified` can be set directly by any `service_role` write, with no evidence and no UPDATE-time validation (`payout_accounts_validate` is INSERT-only).

**Design:**
- Add columns: `verification_method` (`'provider_confirmed'` | `'admin_manual'`), `verification_evidence_ref` (not null when `admin_manual`), `verification_requested_by`, `verification_approved_by`, `verified_at`.
- `verify_payout_account(account_id, method, evidence_ref)` — SECURITY DEFINER. If `method = 'provider_confirmed'`, requires a matching confirmed record from the provider-integration side (exact source table/contract depends on which payout providers you actually integrate — **flagged as a dependency, not assumed**). If `method = 'admin_manual'`, requires caller to hold an authorized admin role **and** a non-null, non-empty `evidence_ref`; rejects an empty/placeholder evidence string, not just a NULL, so "I checked it" without a reference is not accepted.
- `payout_accounts_validate` is extended (per F-02 v1's Stage B, retained here) to also fire on UPDATE, so country/ownership rules apply whenever `payout_method_id` changes, not only at insert.
- **Changing `payout_method_id` or the underlying address/account details automatically clears `is_verified`, `verification_method`, `verification_evidence_ref`, and `verified_at`** in the same trigger that already validates the UPDATE — this is your explicit "changing address/method invalidates previous verification" rule, enforced as a database-level side effect of the change itself, not as a separate step an admin could forget to run.
- No function or trigger sets `is_verified = true` as a bare, evidence-free boolean flip; `verify_payout_account` is the only path, and direct UPDATEs of `is_verified` are blocked by Stage B's extended guard.

**Tables/functions:** new columns on `seller_payout_accounts`; extended `payout_accounts_validate` trigger (invalidation side effect added); new function `verify_payout_account`.

**Dependency flagged, not assumed:** which payment/payout providers WCOFS actually integrates, and what a "genuine provider confirmation" record looks like from each, is not something I can design without that information — `method = 'provider_confirmed'`'s exact validation condition is a placeholder pending that.

**Tests required:** manual verification without an evidence_ref rejected; manual verification by a non-admin rejected; changing the payout method clears verification (re-verification required before withdrawal approval can proceed, tying into F-05's "verified" gate); verification request/approval are recorded with distinct `requested_by`/`approved_by` where your process calls for a two-step flow (matching D-1's pattern, if you want the same two-person structure here — **not assumed**, since you only stated two-person approval explicitly for D-1 and D-5, not D-2; flagged as an open question below).

**Risk:** "admin manual verification allowed only with documented evidence" is enforced as "a non-empty string is present," which stops an empty-box error but cannot verify the evidence is genuine or was actually checked — that remains a human-process control outside the database's reach.

---

## D-3: Seller suspension

**Root cause:** `sellers.account_status` (or equivalent) can be changed directly by `service_role` with no recorded reason, and nothing today distinguishes "suspended" from "active" in terms of what the seller can still do.

**Design:**
- `suspend_seller(seller_id, reason)` — SECURITY DEFINER, requires an authorized admin role, requires non-null/non-empty `reason`, sets status to `suspended`, audited.
- `reinstate_seller(seller_id, reason)` — same pattern, reverse direction.
- New guards on the **business-logic side**, not just the flag: `place_order`'s existing product/seller checks are extended to reject if the product's seller is suspended (new product publish/edit should already be blocked by existing `product_material_edit`-style gating on seller `account_status`, confirmed by re-reading 001-009 — to be verified exactly against the live function body before implementation, not assumed here). **Existing paid orders are explicitly NOT blocked from fulfillment** — this is a read/write distinction: suspension prevents *new* orders and *new* product publishing, but does not touch already-paid `orders`/`order_items` rows or the seller's ability to call `seller_order_lines()` to see and fulfill what's already paid. A separate, not-yet-existing "fraud hold" concept (distinct from suspension) would be needed if you want to also freeze existing order fulfillment — **flagged as a possible future finding, not in scope of D-3 as you defined it.**

**Tables/functions:** new functions `suspend_seller`/`reinstate_seller`; verification (at implementation time, not now) of exactly which existing checks already gate on `account_status` vs. which need extending.

**Tests required:** suspended seller cannot `place_order`'s products be newly ordered (i.e., new orders against their products rejected); suspended seller cannot publish/edit products; suspended seller's existing paid orders remain visible via `seller_order_lines()` and are not auto-cancelled; reason is mandatory on both suspend and reinstate; both actions fully audited with actor and reason.

**Risk:** "blocks new orders" needs a precise definition of *when* in the order lifecycle the suspension check applies — at `place_order` time (recommended, simplest) vs. at `apply_payment` time (would reject a payment for an order placed just before suspension) — **this is a decision I have not assumed; recommend checking at `place_order` only, so an order already placed and awaiting payment is not retroactively broken,** but confirm before implementation.

---

## D-4: Product moderation

**Root cause:** `products.status` can be set to `approved` directly by `service_role`, bypassing the moderation fields (`moderation_note`, `moderated_by`, `moderated_at`) and with no check that the moderator is not the product's own seller.

**Design:**
- `approve_product(product_id)` / `reject_product(product_id, reason)` — SECURITY DEFINER, require an authorized admin role, require `reason` non-null on rejection, stamp `moderated_by`/`moderated_at`.
- Both functions explicitly check **`moderated_by` (the caller) is not the product's own `seller_id`'s associated user** — "sellers must never approve their own products" enforced at the function, not left to role-assignment hygiene alone (defense in depth: even if a seller somehow also held an admin role, self-approval is still blocked).
- A rejected product's existing `status` transition to `'draft'`/resubmittable state is already partially designed in 001-009 v4 (the `product_material_edit()` fix from an earlier correction forces `pending_review` on material edits to an approved product — re-read to confirm the rejected-resubmit path specifically uses the same or an adjacent mechanism; **not fully re-verified against the live function body in this pass, flagged for implementation-time confirmation**).
- Direct `service_role` UPDATE of `products.status` to `approved`/`rejected` is blocked by a new guard once Stage D (below) revokes it; until then, both paths exist side-by-side, which is an explicit, acknowledged gap for the Stage A/D-6 transition period (see below).

**Tables/functions:** new functions `approve_product`/`reject_product`; confirmation needed of the existing resubmission mechanism.

**Tests required:** self-approval blocked even if the seller's user account somehow holds an admin role; approval/rejection require the correct role; rejection without a reason fails; a rejected-then-corrected-and-resubmitted product correctly returns to a reviewable state (exact expected status to be confirmed against existing 001-009 logic, not invented here).

---

## D-5: Role grants — two-person, no self-elevation, strict allowlist

**Root cause:** `admin_roles` has `grant all ... to service_role`; any direct INSERT grants any role, including `super_admin`, to any user, with no check on who is granting it.

**Design:**
- Strict allowlist enforced by a CHECK constraint on `admin_roles.role` (already likely exists as `in (...)` per the earlier-read schema; confirmed present: `'finance_reviewer', 'support'` and others listed at 001-009 line ~98 — to be reconfirmed exhaustively against the live constraint at implementation time, not re-derived from memory here).
- `request_role_grant(user_id, role)` / `approve_role_grant(request_id)` — mirrors D-1's two-person shape exactly: only an existing `super_admin` may call `request_role_grant`; `approve_role_grant` requires a **different** `super_admin` than the requester (self-approval blocked the same way as D-1); the grant itself (the actual `admin_roles` INSERT) happens only inside `approve_role_grant`, not as a separate privileged step.
- No self-elevation: `request_role_grant` additionally rejects a request where `user_id = requester`, closing the narrower case where a super_admin tries to grant themselves a *different* additional role without a second approver — the two-person rule alone already prevents a single actor from completing a grant, but this adds an explicit, cheap extra check against a super_admin naming themselves as the request's subject.
- Direct INSERT into `admin_roles` by `service_role` remains possible until Stage D revokes it (see D-6) — acknowledged gap during the transition.

**Tables/functions:** new table `role_grant_requests` (same shape as D-1's adjustment requests); new functions `request_role_grant`/`approve_role_grant`.

**Tests required:** non-super_admin cannot request a grant; requester cannot approve their own request; a role outside the allowlist is rejected at the constraint level regardless of function logic (defense in depth); a super_admin cannot request a grant naming themselves as the subject; the resulting `admin_roles` row only ever appears after a matching approved request exists (no orphan grants).

---

## D-6: Backend inventory — treat as not yet implemented; sequence replacement-first

**Your instruction, applied directly:** no WCOFS backend source code or connected repository exists in this session (confirmed earlier: no repo linked, no local frontend/backend code found anywhere in this project folder). The old MyShop frontend, if it exists elsewhere, is explicitly **not** assumed to be the WCOFS backend.

**Consequence for sequencing:** because there is no backend today relying on any of the current direct-write paths, Stage A's original "inventory the backend first" caution from v1 is largely moot for *risk of breaking something running* — but your instruction is more specific than that: **design the replacement functions and the future backend API contract first, and do not revoke any `service_role` permission until that replacement implementation and legitimate-workflow tests are ready.** This is a sequencing rule, not merely a risk-avoidance one, so I am treating it as binding regardless of whether a backend exists yet.

Practical sequence this implies:
1. Design (this document + D-1 through D-5 above) — **done, pending your review.**
2. Write and scratch-test the replacement functions/tables (`ledger_adjustment_requests` + its two functions, the extended `seller_payout_accounts` columns + `verify_payout_account`, `suspend_seller`/`reinstate_seller`, `approve_product`/`reject_product`, `role_grant_requests` + its two functions) — requires your separate SQL-writing approval, per your standing rule, before any of it is written.
3. Full regression (183 functional + 21×3 concurrency) re-run after each new function is added, same pattern as every prior stage.
4. Only after step 3 passes for a given table, and only with your separate explicit approval naming that specific REVOKE, remove `service_role`'s direct `INSERT`/`UPDATE`/`DELETE` on that table. This is unchanged from v1's Stage D, now explicitly gated by D-6 rather than merely recommended.

No REVOKE is proposed to happen as part of this design pass. None has been executed. None will be without that explicit, per-table approval.

---

## Additional security requirements (section 2 of your instructions) — how each is addressed in this design

1. **"Possession of the service_role key alone must never grant application-level Admin authorization."** None of the new functions above check a client-supplied role/claim as authorization; each checks the caller's row in `admin_roles` (a server-side table `service_role` itself cannot be impersonated-as-admin by, since the function checks `auth.uid()`/the caller's actual identity, not a bearer token's self-declared role). This mirrors the existing pattern already used by `private.has_role()` in the original files — reused, not reinvented.
2. **"SECURITY DEFINER functions must use a fixed search_path, strict validation, and least-privilege ownership."** Every new function proposed above follows the existing project convention (`set search_path = ''`, owned by the same minimal-privilege owner as the existing money functions, not `postgres` superuser where avoidable — to be confirmed against how 001-011 actually assign ownership at implementation time).
3. **"Admin authorization must rely on trusted database roles, not user-editable metadata."** Confirmed design-wide: every check above is `private.has_role('super_admin')`-style, reading `admin_roles`, never a JWT claim or a client-editable profile field.
4. **"Restrict function EXECUTE permissions."** Every new function's EXECUTE grant is scoped to `authenticated` (for admin-role-gated functions, since the role check happens inside the function body against `admin_roles`, matching the existing project pattern where e.g. `review_withdrawal` is granted to `authenticated` and gates internally) or to `service_role` only where no human end-user should ever call it directly — to be specified exactly per function at implementation time, not left implicit.
5. **"Payment webhooks must independently validate provider signatures."** Out of scope for F-02 specifically (this is already partially covered by the existing `payment_provider_events.signature_valid` field and `apply_payment`'s check of it, confirmed present and tested in the existing suite) — flagged here only to confirm it is not weakened by anything in this document; nothing above touches that path.
6. **"FX rate bounds must be explicitly configured per currency. Do not invent limits."** Directly affects F-02 v1's `record_exchange_rate` sketch: that design is revised here to require a `fx_rate_bounds` reference table (`currency, min_units_per_usdt, max_units_per_usdt`) that **you** populate per currency — no default/invented bound ships with the function. `record_exchange_rate` rejects a rate outside the configured bounds for that currency **or if no bound row exists for that currency yet** (fail-closed, not fail-open), so an unconfigured currency blocks new rate inserts rather than silently accepting anything.
7. **"Payout verification must never be an unrestricted boolean operation."** Directly incorporated into D-2 above (evidence required, invalidation-on-change, no bare boolean flip path left open).
8. **"Apply service_role REVOKEs incrementally, reversibly, and only after individual tests."** Restated explicitly in D-6 above as the binding sequence; no REVOKE is proposed to happen in this pass.
9. **"Preserve all accepted F-04 audit requirements and the separate F-01 patch."** Every new table/function above is designed to carry the same audit-trigger pattern agreed in F-04 (Section 4.6's "every insert always produces exactly one audit row, `via_function` as classification only") once F-04 is implemented; PATCH_F01 is untouched and unmerged (checksum re-verified, see top of this document).
10. **"Do not execute anything in Supabase."** Nothing in this document was executed anywhere. See the consolidated package's access-blockers section for a note on a Supabase connector that has newly appeared in this session's tool list, which I have not used.

---

## What I have NOT done
No SQL file created or changed. No migration created. No trigger, function, table, or REVOKE actually applied to any database, scratch or Supabase. No new one-step privileged function created (the explicit thing you said not to build). PATCH_F01 remains separate and unmerged, checksum-verified unchanged immediately before this document was written. The newly available Supabase MCP connector was not called.
