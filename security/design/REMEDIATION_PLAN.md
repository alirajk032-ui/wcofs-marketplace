# WCOFS security remediation plan: findings F-02 to F-07

Status: **PLAN ONLY, for your approval.** No SQL file was changed, PATCH_F01 is not merged, 012-013 are not created, nothing was run, nothing touched Supabase.
Re-checked today before writing: the three SQL files still have the same checksums as in the validation report (001-009 v4 `a483ec662ab9`, 010 v3 `637de4a20dff`, 011 v2 `532aba5a9f9e`), and `patches/` still holds only PATCH_F01.

Evidence base: the executed probes and tests in `REPORT.md` and `results/probes.txt`, plus reading the SQL. Where I do not know your business rule, it is listed under "Decisions I need from you" and I have not assumed an answer.

Severity labels are the ones from the report. Effort sizes (S/M/L) are rough.

---

## F-02 (MEDIUM-HIGH): the server key can write money tables directly

### 1. Root cause
`001-009` ends every table with `grant all on <table> to service_role` (e.g. lines 245-246, 467-468, 529, 551, 574, 701-702, 824, 1007, 1253-1257). The service key also bypasses RLS. The guard triggers protect some columns (orders, payments, ledger update/delete, withdrawals) but nothing stops an INSERT or UPDATE the guards do not anticipate. Specific confirmed gaps:
- `ledger_entries`: service_role can INSERT any `adjustment` (needs only a memo) or a `sale_gross` with no payment. No audit row, actor NULL.
- `exchange_rate_snapshots`: INSERT of a forged live rate is allowed and not audited. Pricing reads the latest snapshot.
- `orders`: status can be set to `paid` directly (audited, but no payment or ledger).
- `payments`: a row can be inserted directly (audited).
- `seller_payout_accounts`: `is_verified`, `vault_secret_id`, `seller_id` and `payout_method_id` can be changed. The country check trigger (`payout_accounts_validate`, line ~1339) is **BEFORE INSERT only**, so UPDATE bypasses it.
- `sellers`: `user_id` re-point, insert without an approved application, delete.
- `products`: direct approval, move to another seller.
- `platform_settings`: direct update bypasses `update_platform_settings` (fee to 0).
- `admin_roles`: grant super_admin.
This is not a bug in one function; it is the absence of a "service_role only through functions" boundary.

### 2. Safest practical solution (layered, smallest step first)
A. **Close what has no legitimate direct-write use**, using REVOKE (reversible, no data change). Because the money functions (`apply_payment`, `apply_refund`, `request_withdrawal`, `review_withdrawal`, `place_order`, expiry) are SECURITY DEFINER and run as the owner, they keep working:
   - revoke INSERT/UPDATE/DELETE on `ledger_entries`, `payments`, `order_items`, `fx_quotes`, `exchange_rate_snapshots`, `withdrawal_*` from `service_role`; keep SELECT.
   - give the rate fetcher a narrow function `record_exchange_rate(...)` (validates positive rate, plausible bounds, valid_until, source allowlist, writes an audit row) instead of table INSERT.
   - give admins a narrow `post_ledger_adjustment(seller, amount, memo, ...)` that requires a role and writes an audit row (see decision D-1 about approvals).
B. **Add the missing column/row guards** where service_role must keep some access: make `payout_accounts_validate` also run on UPDATE (country, ownership, verified-flag rules); add guard triggers on `sellers` (immutable `user_id`, `application_id`), `products` (immutable `seller_id`; approval only via the moderation columns), `orders` (reject `paid` unless a succeeded payment exists), `platform_settings` (reuse the same bounds as the RPC).
C. **Route privileged admin actions through functions** (approve seller, verify payout account, suspend seller, grant role) each with a role check and an audit row, then revoke the direct table grants in a later step once the backend uses them.
D. **Operational controls, outside the database**: the service key only in Edge Functions/server env, never in a client or repo; rotate it; alert on unusual service_role activity.

### 3. What changes
- SQL: new migration(s) (a "012-style" hardening migration, **not created**) with REVOKEs, new SECURITY DEFINER functions, extra triggers. Possible edits to 001-009 grants if you prefer the fix at source (new v5). 010: audit triggers (see F-04).
- Backend: every Edge Function/job that today would use the service key for table writes must call the new functions. **No backend code exists yet in what I have seen**, so this is the cheapest moment to set the boundary.
- Docs: a "service key usage" rule and a key-rotation runbook.

### 4. Security and business impact
- Removes the "one leaked key can mint money or forge rates" path at the database level; a leaked key could then only call functions that validate and audit.
- Business impact: admin operations (adjustments, verification, approvals) need a function instead of an ad hoc UPDATE. Slightly slower to build, much easier to audit.

### 5. Tests required
- For every probe in `tests/03_probes.sql` that is ALLOWED today, an expected-outcome test that becomes BLOCKED (ledger mint, fake sale credit, forged rate, direct paid, direct payment row, verified flag, vault_secret_id, cross-country method UPDATE, seller user_id re-point, product seller move, fee to 0, grant super_admin without role).
- Positive tests: each money function still works as before (full 183-check functional suite unchanged) and under concurrency (21 checks).
- New function tests: `record_exchange_rate` rejects non-positive, absurd (e.g. 1 KHR/USDT), stale dates, unknown source; `post_ledger_adjustment` rejects non-admin, requires memo, writes audit with actor.
- Privilege query test: list of table privileges for service_role equals an approved allowlist (a regression guard against new `grant all` lines).

### 6. Risks and limitations
- Cannot make the service key harmless: it is still the database owner-level key for functions; anything the functions allow is still possible. The functions must be small and strict.
- Revoking grants can break unknown backend code; do it after an inventory, and in stages with the tests above.
- Supabase's own tooling (dashboard, migrations) may use roles other than service_role; the scratch DB cannot reproduce real Supabase ownership. **Needs a staging Supabase project to verify.**
- Two-person approval for adjustments (if you want it) is a larger design.

---

## F-03 (MEDIUM, privacy): finance reviewers can read all orders and order lines

### 1. Root cause
RLS policies `orders_read` (001-009 line ~705) and `order_items_read` (~716) include `private.has_role('finance_reviewer')`, so the role sees every buyer id and every seller's lines. Reviewers also read sellers, profiles and masked payout accounts. A user can hold both `finance_reviewer` and a seller account; nothing prevents that combination.

### 2. Safest practical solution
Principle: a reviewer should see what a review needs, nothing more. Candidate design (needs your decision D-3):
- Remove reviewer from `orders_read` / `order_items_read`.
- Give reviewers a narrow view/function for what finance really needs: payment exceptions with order reference, amount and currency, but **no buyer identity**, and no other sellers' line items.
- Optionally forbid dual roles: a trigger on `admin_roles` insert that rejects a user who owns a seller account, and one on `sellers` that rejects a reviewer. (Self-review is already blocked in `review_withdrawal`.)
- Keep audit_logs super_admin only (already tested).

### 3. What changes
- SQL: RLS policy edits in 001-009 (v5) or a hardening migration that drops and recreates the two policies; new view/function; optional dual-role triggers. `resolve_payment_exception` and `review_withdrawal` read through their own SECURITY DEFINER code, so they should not need reviewer table reads (to be confirmed by tests).
- Backend/admin UI: any reviewer screen that lists orders must use the new view.

### 4. Impact
- Removes competitor-sales and buyer-identity exposure to a reviewer-seller. Reduces personal-data exposure generally.
- Business: reviewers lose ad hoc order browsing; support/dispute handling may need a separate role (decision D-3).

### 5. Tests required
- As reviewer: SELECT on `orders`/`order_items` returns 0 rows; the new view returns exceptions without buyer id; `review_withdrawal` and `resolve_payment_exception` still work.
- As reviewer-and-seller (if dual roles stay allowed): cannot read other sellers' lines, buyers, or ledger.
- If dual roles are banned: both insert orders (role first, seller first) are rejected; existing data migration check.
- Rerun `tests/01_functional.sql` section "reviewer who is also a seller": the FINDING F-03 check should flip to the new expected behaviour.

### 6. Risks and limitations
- Unknown workflows: support or fraud review may legitimately need buyer data. Do not remove access until D-3 is answered.
- Existing reviewer accounts that are also sellers (if any exist in your real data) would be affected by a dual-role ban; I cannot see your real data.

---

## F-04 (MEDIUM): audit coverage gaps

### 1. Root cause
`010` installs audit triggers on 14 tables (+ settings tables), and `011` adds two. Not covered: `currencies`, `exchange_rate_snapshots`, `fx_quotes`, `order_items`, `ledger_entries` (direct inserts have no actor), `profiles` INSERT/DELETE (the profile trigger logs only `account_status` changes), `auth.users`-driven events. The 010 header listed some of these as deliberate exclusions; the probes confirm they leave no trace.

### 2. Safest practical solution
Add triggers in tiers, by value:
- **Must**: `currencies` (UPDATE/DELETE/INSERT: `minor_digits` changes all money maths), `exchange_rate_snapshots` INSERT, `ledger_entries` rows whose `source = 'admin_adjustment'` or whose actor is NULL and which did not come from a money function.
- **Should**: `order_items` INSERT is already implied by `orders` INSERT; instead audit only anomalies (insert outside `place_order`). `fx_quotes`: audit only manual inserts.
- **Decision**: profile INSERT/DELETE (see D-6 on privacy). If audited, log only the id and the event type, no personal fields, so `audit_anonymize_user` still works.
Reuse existing `private.audit_row_change` and redaction. Watch volume: do **not** audit every normal ledger row or quote; mark system-generated rows as such (metadata `via_function`) so only direct writes stand out.

### 3. What changes
- SQL: new triggers (in 010 v4 or a hardening migration); a small helper to tell "written by a SECURITY DEFINER money function" from "direct write".
- 010 retention floors apply automatically (already tested).
- Backend: none.

### 4. Impact
- Closes the evidence gap behind F-02: even if a direct write is still possible, it leaves a row. Supports incident response.
- Cost: more audit rows (storage, and retention job load).

### 5. Tests required
- Each probe in the "audit-gap" group changes from audit_rows=0 to the expected count; with correct actor_role and `[redacted]` keys where relevant.
- Money functions do **not** create noise rows (count of audit rows after a normal place_order/apply_payment run equals the current baseline).
- Redaction test for new triggers (no raw values for secret-like keys).
- Retention/anonymisation tests still pass on the larger table; trigger count assertion updated (currently 17).
- Performance sanity: 10k orders insert time before/after (scratch only).

### 6. Risks and limitations
- Audit rows written by triggers cannot stop an attacker, only record. Records written by a compromised service key can be read, but not edited (append-only).
- Over-auditing creates privacy burden (anonymisation rules apply).
- Real Supabase auth events (logins, user deletion done through the Auth API) are not visible to these triggers except via `auth.users` changes; I cannot test that here.

---

## F-05 (MEDIUM, funds): no EIP-55 checksum for ERC20/BEP20 addresses

### 1. Root cause
PostgreSQL has no Keccak-256, so `private.is_valid_usdt_address` checks only `0x` + 40 hex and non-zero for EVM networks. A typo that stays valid hex is accepted and funds are unrecoverable. `request_withdrawal` is granted to `authenticated`, so a check placed only in an Edge Function can be bypassed by calling the RPC directly. (Details: `docs/EIP55_server_side_requirements.md`; Tron is checked in the database and tested.)

### 2. Safest practical solution
Recommended **Option A (verified flag before approval)**:
- Add `address_checksum_status` (`not_required`, `pending`, `verified`, `rejected`, `unverifiable_lowercase`) to `withdrawal_requests`.
- A server job (service_role, using a maintained library such as viem/ethers) verifies EIP-55 for ERC20/BEP20 and sets the status through a narrow function `set_address_check(withdrawal_id, status)`.
- `review_withdrawal('approve')` refuses unless the status is `verified` (or `not_required` for TRC20/local).
- Interim stopgap, needs D-5: allow only TRC20 withdrawals (checksum verified in DB) until Option A is live.
Alternatives: B (revoke direct RPC, Edge Function only: bigger signature change), C (Keccak in PL/pgSQL: slow, large, must be proven), D (reviewer checks by eye: weakest).

### 3. What changes
- SQL: new column + function + a condition inside `review_withdrawal` (011 v3 or a hardening migration); `withdrawal_guard` must keep the field read-only for users.
- Backend: a verification job/Edge Function with a real EIP-55 library; admin UI shows the status.
- Test tool: `tools/eip55_reference.py` can generate test vectors (not for production).

### 4. Impact
- Prevents irrecoverable loss from mistyped ERC20/BEP20 addresses, even against direct API callers.
- Business: ERC20/BEP20 withdrawals gain one extra step and a possible delay; lowercase addresses need a policy (D-5).

### 5. Tests required
- DB: approve blocked while pending/rejected/unverifiable; allowed when verified; TRC20 and local unaffected; user cannot set the status; service_role function validates its inputs; history rows record the change with actor/source.
- Vector tests with the four official EIP-55 vectors plus typo, swapped pair, case flip, all-lowercase, all-uppercase (reference tool vs the production library output must agree).
- Concurrency: two reviewers approving while the check runs.
- Backend: library result equals reference tool on 1000 random addresses (not run yet).

### 6. Risks and limitations
- The database trusts the server job's verdict; a compromised service key could mark `verified` (ties to F-02; make the function validate that the address matches what was checked, e.g. store the checked address hash).
- A checksum proves typo-free, not ownership; a correct address belonging to someone else is still possible.
- EIP-55 does not apply to Tron; other networks are not supported today.

---

## F-06 (LOW, by design): a refund arriving before its payment fails with a retryable error

### 1. Root cause
`apply_refund` raises "payment not found (retry after the payment event has been applied)" if the provider's refund event is processed before the payment event. Providers do not guarantee event order. The database is behaving correctly (tested: the retry nets the ledger to zero); the risk is a **backend** that drops the failed event.

### 2. Safest practical solution
Backend-side, no SQL change required:
- The webhook worker stores every signed event (already: `payment_provider_events`), processes with retry and exponential backoff, and keeps the event in a "retry" state when the error is the retryable one.
- Dead-letter alert after N retries or T minutes; a runbook for finance.
- Optional DB support: a queue/status column on events (needs your approval; adds schema).

### 3. What changes
- Backend: webhook worker/retry logic, alerting. SQL: none required; optional status column on `payment_provider_events` (note: that table is append-only with one controlled purge, so a status column needs the guard reviewed).

### 4. Impact
- Prevents a refund that is silently never applied (customer refunded at provider but seller credit not reversed).
- Business: needs a defined retry window (D-4).

### 5. Tests required
- Backend integration test: deliver refund before payment, then payment; final state refunded and ledger nets to zero.
- Failure test: payment never arrives, refund dead-letters and raises an alert.
- Duplicate delivery of both events in any order is idempotent (extends concurrency C7/C8).
- DB: existing tests C7/C8 remain.

### 6. Risks and limitations
- Retry state lives in the backend I have not seen; I cannot test it here.
- A refund event for a payment that never existed stays unresolved until a human acts.
- Partial refunds remain unsupported by design (the function rejects them with 0A000): if your provider can send them, that is a separate business-rule decision.

---

## F-07 (LOW): profile audit behaviour (and the gap that overlaps F-04)

### 1. Root cause
Not a defect in what exists: the profile audit trigger is deliberately narrow (only `account_status`, no personal fields), confirmed by tests. The residual gap is that profile INSERT and DELETE leave no audit row, and that a user's account status can only be changed by service_role (correct), but nothing records an admin's suspension reason.

### 2. Safest practical solution
Keep the minimal-data design. After D-6 is answered, add id-only audit rows for profile creation/deletion and (optionally) a reason field for suspensions written through a function `set_account_status(user, status, reason)` that audits the actor and reason.

### 3. What changes
- SQL: small trigger addition (folded into the F-04 change); optional new function. Backend: admin action calls it.

### 4. Impact
- Better accountability for suspensions and account deletion with minimal personal data stored; interacts with data-deletion obligations (`audit_anonymize_user`).

### 5. Tests required
- Insert/delete produce id-only rows with no display name/country; suspension through the function logs actor+reason; a user cannot change own status (already tested); anonymise-user test still leaves no user id in the run log.

### 6. Risks and limitations
- Legal/privacy retention rules for your jurisdictions are not something I can decide; please confirm with whoever advises you.
- Deleting an auth user through the real Supabase Auth API may behave differently from the scratch stub.

---

## Decisions I need from you (I have not assumed any of these)
- **D-1 (F-02)** Who may post manual ledger adjustments, how often, and do you want two-person approval? Is there any legitimate reason for the backend to write `ledger_entries`, `payments` or `exchange_rate_snapshots` directly, other than through the existing money functions?
- **D-2 (F-02)** Which admin actions must exist (approve seller, verify payout account, suspend seller, grant roles, moderate products) and who performs them (super_admin through the app, or a backend job)?
- **D-3 (F-03)** What must a finance reviewer see to do their job? Should reviewers ever see buyer identity? May one person be both a seller and a reviewer?
- **D-4 (F-06)** How long should a refund be retried before it needs human attention, and who gets alerted?
- **D-5 (F-05)** Policy for all-lowercase EVM addresses (reject, or accept only after extra confirmation)? Should ERC20/BEP20 be switched off until the checksum step exists?
- **D-6 (F-04/F-07)** Should profile creation/deletion be audited at all, and what privacy or deletion obligations apply to you?
- **D-7 (all)** Do you want a Supabase **staging** project for verification? I cannot test real Supabase behaviour from here, and several fixes (grants, ownership, Auth deletion) depend on it. (I would only do this with your explicit permission and your own project.)

## Recommended implementation order (safest first)
0. **Prerequisite, with your OK:** merge PATCH_F01 into a corrected version and re-run all suites. It is a confirmed money bug and every later test should run on top of it.
1. **F-04 audit coverage (must tier)**. Additive, no behaviour change, gives visibility before anything is restricted. Then answer D-6 and fold in F-07.
2. **F-02 step A inventory + step B guards** (new triggers, UPDATE validation, function wrappers). Still no revokes.
3. **F-02 step A revokes** in stages (`exchange_rate_snapshots`, then `ledger_entries`, `payments`, `orders`, others), re-running the full suites and probes after each stage; then step C admin functions and the grants cleanup.
4. **F-05** before any real ERC20/BEP20 withdrawal is enabled; if that cannot be ready, use the TRC20-only interim (D-5). It protects against irrecoverable loss, so I rank it above F-03.
5. **F-03** once D-3 is answered (policy changes can lock out legitimate staff if done blind).
6. **F-06** backend retry and alerting, in parallel with any step once the webhook worker is written (no SQL dependency).
7. **Staging verification on Supabase** (if you approve D-7), then and only then 012-013 and any claim of readiness. Even then, not "production-ready" without an independent review.

Each step ends the same way: the full functional suite (183), concurrency suite (21), and probes re-run, with results saved and any changed expectation explained, never silently edited.
