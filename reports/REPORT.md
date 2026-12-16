# WCOFS validation report

Date: 2026-12-12. Local scratch PostgreSQL 16.15 only. **Nothing was run against Supabase. Not production-ready.**

## 0. Files checked first
| File | Version found | Lines | sha256 (first 12) |
|---|---|---|---|
| wcofs_combined_001_009.sql | v4 (header "corrected v4") | 1364 | a483ec662ab9 |
| 010_audit_logs.sql | v3 (header "corrected v3") | 680 | 637de4a20dff |
| 011_business_functions.sql | v2 (header "corrected v2") | 1751 | 532aba5a9f9e |

All three were present, so I did not stop. Originals are unchanged; `sql/` holds copies. Cosmetic: the 010 header says it depends on "001-009 v3" although it needs v4 (comment only).

## 1. Results
| Suite | Original files | Original + PATCH_F01 |
|---|---|---|
| Functional (183 checks) | 183 pass, 0 fail | 183 pass, 0 fail |
| Concurrency (21 checks) | **18 pass, 3 FAIL** (F-01) | 21 pass, 0 fail (3 full runs) |
| Probes (informational) | see section 3 | same |

### Corrections to my earlier report (honest)
- I earlier said "83 checks, all passed". The suite now has 183 checks. My earlier run's output was cut off by a `head` filter, so I cannot prove all of the earlier checks ran. Treat "83 passed" as unreliable; the 183 figure comes from a complete run with the per-check list saved in `results/functional.txt`.
- Two checks were placeholders that always passed (`true`), and a third was vacuous (`... or true`). All three are replaced or removed. Other test mistakes of mine, fixed: wrong expected balances (I forgot a 9.15 USDT sale credit), a wrong column name, a test that excluded the pgcrypto extension incorrectly, and a concurrency setup that silently left order expiry switched off (the first "payment vs expiry" run proved nothing; fixed and shown to exercise both outcomes: 13-16 paid-first / 24-27 cancelled-first of 40).

## 2. Confirmed findings (executed on PostgreSQL)

| ID | Severity | Finding | Status |
|---|---|---|---|
| F-01 | **HIGH** (money) | **Concurrent withdrawals can overdraw a seller.** `private.available_balance()` ignored ledger rows with `available_at > now()`; `now()` is the transaction start time, so a hold written by a transaction that started slightly later was invisible to an earlier-started waiting transaction. Reproduced deterministically (C3c: balance 50, two overlapping 30 USDT requests, both accepted, balance -10) and by 8 parallel requests (balance went to -22.55 / -52.55). The ledger backstop trigger uses the same function so it missed it too. | **Fixed by `patches/PATCH_F01_available_balance_holds.sql`** (holds/releases count immediately; sale credits still follow the hold period). Verified: C3a/C3c pass, 3 full concurrency runs 21/21, functional unchanged. Patch not yet folded into 001-009; needs your OK. |
| F-02 | **MEDIUM-HIGH** | `service_role` can directly write money-critical tables with no function in the way (probes, all ALLOWED): insert a ledger `adjustment` of 1,000,000 USDT or a fake `sale_gross` credit (**no audit row, actor NULL**); mark an unpaid order `paid` (audited); insert a forged live exchange-rate snapshot (rate 1 KHR/USDT, **not audited**) which pricing would then use; mark payout accounts `is_verified`, write `vault_secret_id`, move an account to another seller, point it at another country's payout method (country check does not stop UPDATE by service_role); re-point `sellers.user_id`, insert a seller without an approved application; approve a draft product directly; set fees to 0 directly bypassing `update_platform_settings`; grant `super_admin` (audited). Also ALLOWED: inserting a `payments` row directly with no provider event (audited). Blocked by constraints: negative stock, fee_pct 100, marketplace fee 100. This is inherent to the Supabase service key; the database does not limit it. | Not changed (business/design decision). Mitigations in section 5. |
| F-03 | **MEDIUM** (privacy) | `finance_reviewer` can read **all** orders and order_items (buyer ids, every seller's lines), all sellers, profiles, payout accounts (masked), plus withdrawals and exceptions. A user who is both reviewer and seller therefore sees competitors' sales. Self-review is correctly blocked (approve and reject of own withdrawal: 42501); cross-review is allowed; audit_logs stays hidden. | Not changed. Needs your rule: restrict reviewer reads to what review needs. |
| F-04 | **MEDIUM** | **Audit gaps confirmed** (operation succeeds, zero audit rows): fx_quotes insert, exchange_rate_snapshots insert, currencies update and delete (changing `minor_digits` alters all money maths), order_items insert, profile insert, profile delete, ledger_entries insert. Audited as designed: sellers, products, orders, payments, payout accounts/methods, platform_settings, admin_roles, withdrawals, profile `account_status` changes. | Not changed. Recommendation: add audit triggers for currencies and exchange_rate_snapshots; audit or restrict direct ledger inserts. |
| F-05 | **MEDIUM** (funds) | **EIP-55 checksum not enforced for ERC20/BEP20**; and `request_withdrawal` is callable directly by sellers, so a server-only check could be bypassed. | See `docs/EIP55_server_side_requirements.md`. Not changed. |
| F-06 | LOW (by design) | A refund event arriving before its payment is applied raises a retryable error ("payment not found"). After the payment is applied, the retry succeeds and nets to zero (tested C8). The provider/webhook layer must retry. | Documented. |
| F-07 | LOW | Profile audit behaviour confirmed: only `account_status` changes are logged, with only that key (no display name / country). Insert and delete of profiles are not logged (F-04). A user cannot change own `account_status`. | OK as designed. |

### Tested and passed (selected)
- Duplicate payment: same event 12x at once = 1 applied, 11 replayed, 0 errors, one ledger credit. Six different payment ids for one order at once = 1 applied, 5 `duplicate_payment` exceptions.
- Same idempotency key 8x at once for withdrawals = one row, one hold.
- Payment vs expiry (40 rounds) and payment vs buyer cancel (25 rounds): every round consistent (paid + credited, or cancelled + not credited + exactly one exception), stock books balanced, no deadlocks.
- Last item in stock, 8 buyers at once: one wins, stock 0.
- Same refund 8x at once: one refund, ledger nets to zero.
- Reviewer who is also a seller: own withdrawals blocked, cross review allowed, history rows record the reviewer.

## 3. Not tested (risks I could not test here)
1. Real Supabase: PostgREST role switching, real `auth.uid()` from JWT, real default privileges, pgcrypto in the `extensions` schema, function ownership by `postgres` (this scratch DB ran as superuser, so RLS bypass-by-owner effects are not reproduced).
2. pg_cron jobs (extension not installed; the guarded blocks only print a notice).
3. Connection pooling (transaction mode), statement/lock timeouts, load and scale, long-running deadlock behaviour beyond these races.
4. EIP-55 inside the database (impossible without Keccak); Tron validation tested with one known-valid address plus negative cases only.
5. Currencies other than KHR/USD/EUR in money maths; partial refunds (not supported by design); restocking on refund (not done by design).
6. Business-rule assumptions still unconfirmed by you: 15-minute expiry floor, audit retention floors (30/365 days), full refunds only, fee handling, reviewer scope.
7. Late payment racing expiry is safe in tests, but the policy for what finance does with the resulting exception (refund at provider) is an operational process, not code.
8. Missing workflows (unchanged from before): seller suspension effects, payout-account verification workflow, admin-role management, rate limiting.

## 4. SQL changes made
Only `patches/PATCH_F01_available_balance_holds.sql` (new file). No original file was modified.

## 5. Recommendations (not applied)
F-02: keep the service key out of any client; give Edge Functions narrow functions instead of table access; consider revoking `INSERT` on `ledger_entries` and `exchange_rate_snapshots` from `service_role` (the SECURITY DEFINER functions would keep working) and adding audit triggers; add alerts on service_role writes.

## 6. 012-013
Not created, as you asked. Suggested order once you approve: fold PATCH_F01 into a corrected 011 (v3) or 001-009 (v5), then decide F-02/F-03/F-04/F-05 rules, then 012-013.
