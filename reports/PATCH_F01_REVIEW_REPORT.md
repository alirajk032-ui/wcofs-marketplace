# PATCH_F01_available_balance_holds.sql — independent review and test report

**Status: review and test only. No original SQL file modified. The patch was applied ONLY inside a disposable local PostgreSQL 16.15 database (`wcofs_patchcheck`), never merged into `sql/wcofs_combined_001_009.sql`, `sql/010_audit_logs.sql`, or `sql/011_business_functions.sql`. Nothing touched Supabase or any production system.**

Checksums of all three original files and the patch file were verified identical before and after this exercise (see Section 5). The patch remains a standalone file.

---

## 1. Static review against the exact originals (001-009 v4, 010 v3, 011 v2)

### 1.1 Seller row locking and fresh balance reads after lock acquisition — **PASS**
Both call sites that check balance acquire the seller row lock *before* calling `private.available_balance()`:
- `request_withdrawal()` (011, line 1286): `select * into v_seller from public.sellers s where s.user_id = v_uid for no key update;` — then, later at line 1324: `v_avail := private.available_balance(v_seller.id);`. The lock is taken first, the balance is read after.
- `private.ledger_hold_guard()` (011, lines 271-273): `perform 1 from public.sellers s where s.id = new.seller_id for no key update;` immediately followed by the balance check.

`available_balance()` is `language sql stable`. Under READ COMMITTED (Postgres default, and what Supabase/PostgREST use), each top-level SQL statement inside a PL/pgSQL function takes a fresh snapshot regardless of the called function's volatility marker. So once the `FOR NO KEY UPDATE` wait on the seller row is satisfied (i.e., any concurrent holder has committed), the very next statement — the balance check — sees that holder's committed rows. This was true before the patch too; what the patch changes is *what the balance means*, not *when it is read*. Confirmed correct.

### 1.2 Concurrent withdrawal safety under READ COMMITTED — **PASS (fixes the defect, does not introduce a new one)**
The original bug: `available_balance()` filtered on `available_at <= now()`. `now()` is the transaction's start time, not read time. A `withdrawal_hold` row written by a transaction that *started later* than a waiting transaction carried a later `available_at`, so the waiting transaction — even after being unblocked by the row lock and re-reading — did not count that hold, because the filter compared timestamps rather than "did this hold exist when I looked." Two overlapping withdrawals could then both pass the check.

The patch changes the filter to: count a row if `available_at <= now() OR entry_type IN ('withdrawal_hold','withdrawal_release')` — i.e., holds and releases always count immediately, regardless of their stored timestamp, since they represent money already committed/released rather than money becoming available after a hold period. Ordinary sale credits/fees still respect `available_at` (seller hold period), unchanged.

This does not weaken the seller-row lock serialization already in place (1.1); it only fixes what the serialized check computes. No new race is introduced: the function remains `STABLE`, takes no locks itself, and is only ever called from within a context that already holds the seller row lock at both existing call sites.

### 1.3 Idempotency under simultaneous duplicate requests — **PASS (unaffected by the patch)**
The patch does not touch the idempotency-key / `request_hash` matching logic in `request_withdrawal()`, nor the advisory-lock/row-lock pattern that serializes duplicate calls. That logic is independent of `available_balance()`'s balance definition. Confirmed unaffected by reading the surrounding code; confirmed behaviorally by the test suite (Section 3: C3b, "same idempotency key x8 simultaneously", still produces exactly one row).

### 1.4 `seller_balances` view grants, RLS and `security_invoker` compatibility — **PASS**
Original view (001-009, lines 1048-1064): `with (security_invoker = true)`, 4 columns (`seller_id, total_usdt, available_usdt, pending_usdt`), followed by `revoke all ... from anon, authenticated; grant select ... to authenticated; grant select ... to service_role`.

The patch's `create or replace view` keeps `security_invoker = true` and the identical 4-column name/order/type signature. PostgreSQL preserves a view's existing ACL and `security_invoker` setting across `CREATE OR REPLACE VIEW` as long as the column list is unchanged (adding columns is allowed; removing or reordering is not and would have errored — it did not). Verified directly in the test database after applying the patch: `authenticated` still has exactly `SELECT`, `anon` has nothing, no new grant was introduced. RLS on the underlying `sellers`/`ledger_entries` tables is unaffected, since `security_invoker = true` means the view still runs under the *caller's* RLS, not the patch author's.

### 1.5 Function ownership, privileges and existing trigger compatibility — **PASS**
`CREATE OR REPLACE FUNCTION` preserves the existing owner and ACL when the signature (name + argument types) is unchanged, which it is (`private.available_balance(uuid)`). Verified directly in the test database: owner is still `postgres` (the migration-applying role), `EXECUTE` is still revoked from `public`/`anon`/`authenticated` and granted only to `service_role` — identical to the original grants at 001-009 lines 1039-1040, which the patch file does not restate or touch.
`private.ledger_hold_guard()` (the one trigger function that calls `available_balance()`) required no change and was not touched by the patch; it continues to resolve to the replaced function body automatically, since PL/pgSQL functions are late-bound by name/signature. No trigger redefinition was necessary or performed.

**All five points reviewed: no defect found in the patch relative to the originals.**

---

## 2. Patch applied to a disposable database (not merged into any file)

- Server: local scratch PostgreSQL 16.15, Unix socket only (`/tmp/wcofs_sock`), no network listener.
- Database: `wcofs_patchcheck`, created fresh, dropped-and-recreated from `scratch_supabase_stub.sql` + the three original files + `PATCH_F01_available_balance_holds.sql` applied as its own, final `psql -f` step — a 4th file loaded into the database, not a text merge into files 1-3.
- Confirmed post-apply in that disposable database (not in any file): `private.available_balance` body contains the `withdrawal_hold`/`withdrawal_release` clause; function owner/grants and view grants match Section 1.4/1.5 exactly.
- The three original `.sql` files and the patch file itself: byte-identical (sha256) before and after this entire exercise — see Section 5.

---

## 3. Full suite results (disposable database, patch applied)

| Suite | Result |
|---|---|
| Functional (`tests/01_functional.sql`, 183 checks) | **183 passed, 0 failed** |
| Concurrency run 1 (`tests/02_concurrency.sh`, 21 checks) | **21 passed, 0 failed** |
| Concurrency run 2 | **21 passed, 0 failed** |
| Concurrency run 3 | **21 passed, 0 failed** |

**Failed tests: none, in any of the 4 runs.**

Of particular relevance to this patch, from the concurrency suite:
- **C3a** (8 withdrawal requests racing a shared balance): at most `floor(balance/30)` succeed, balance never goes negative. Pass in all 3 runs.
- **C3b** (same idempotency key, 8 simultaneous callers): exactly one withdrawal row created. Pass in all 3 runs.
- **C3c** (deterministic two-transaction overlap: balance 50, two 30-unit requests, one must start waiting on the seller lock before the other commits): exactly one of the two succeeds, balance stays non-negative. Pass in all 3 runs. This is the exact scenario that reproduced F-01 against the un-patched function (see `results/concurrency_ORIGINAL_FILES_no_patch.txt` from the earlier validation run: C3a and C3c both failed, with the balance going negative, e.g. to -22.55 and -10.00).

Raw output saved to `results/concurrency_PATCHREVIEW_run{1,2,3}.txt` and `results/functional.txt` under this project folder.

---

## 4. Risks and limitations (unchanged from the earlier validation report; repeated here for completeness)

- This is a **local scratch cluster with stand-in roles**, not Supabase. Not verified: real PostgREST role switching, the real `auth` schema and default privileges, pg_cron, or function ownership under Supabase's actual migration-applying role (this scratch DB runs as a superuser throughout, which the real deployment will not).
- The fix addresses only the `available_balance()` / hold-timing defect (F-01). It does not address F-02 through F-07, which remain open per the separate remediation plan and are explicitly out of scope for this review.
- `STABLE` + per-statement snapshot behavior under READ COMMITTED is correct for PostgreSQL/Supabase as configured; it would not be safe to assume the same behavior under a different isolation level (e.g., SERIALIZABLE would behave differently, though more conservatively, not less safely) — this was not tested, since the original migrations do not set a non-default isolation level.
- Three repeated concurrency runs showing 0 failures each is strong evidence against the specific race reproduced, but is not a formal proof of absence of all possible races; it does not substitute for load testing or testing against a real Supabase/Postgres connection-pooler configuration (e.g., PgBouncer transaction mode), which has not been done.

**This review does not claim the patch, or WCOFS as a whole, is production-ready.** It confirms the patch fixes the specific defect it targets, does not regress any of the 183 functional checks or the other 20 concurrency checks, and preserves the existing grants, ownership, RLS posture, and trigger wiring it touches.

---

## 5. Integrity check (before and after this review)

| File | SHA-256 | Changed? |
|---|---|---|
| `sql/wcofs_combined_001_009.sql` | `a483ec662ab90128e7ff304a2e65b8a002623438026713aad37578d6ee2f59b6` | No |
| `sql/010_audit_logs.sql` | `637de4a20dff46ed0dd5814fff8fee0c0e1402ec88ae9e7f1edf975543fbabcb` | No |
| `sql/011_business_functions.sql` | `532aba5a9f9e3084e67d7387db2811b80a44c4aaaac8ad8aa40e0a786eac19fe` | No |
| `patches/PATCH_F01_available_balance_holds.sql` | `228e406f23874669a717385c8f771cf50c914003fdc411b967ecf0c1d7429ca0` | No |

All four identical to the values recorded in `STEP1_SQL_FREEZE_REPORT.md`. The patch was not merged into any original file. No migration 012/013 was created. Nothing was run against Supabase.
