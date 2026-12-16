# WCOFS — F-04 `ledger_entries` audit trigger: test specification (for review)

**Status: test specification only. No SQL written, no migration created, no trigger built, nothing run. Original SQL files unchanged (checksums re-verified immediately before this document). PATCH_F01 remains unmerged. Nothing touched Supabase.**

This specification targets the design accepted in `STEP2_F04_AUDIT_HARDENING_DESIGN.md` Section 4.6 (the `zz_audit_ledger_entries` trigger and the `metadata.via_function` classification tag). It covers item 3 of that design's summary table only — the `ledger_entries` audit trigger, not the currencies/exchange-rate/profiles items, which would get their own specs. It is written so that once SQL is approved and written, these tests can be run on the disposable scratch cluster exactly as the existing `tests/01_functional.sql` / `tests/03_probes.sql` suites are, without redesigning the test approach.

Every test below assumes the design as written: the trigger fires on every `ledger_entries` INSERT with no exceptions, and classifies via `metadata.via_function` (function name, or `NULL` for a direct write) without ever skipping, merging, or abbreviating the row.

---

## 1. Exactly one full audit row per `ledger_entries` INSERT

**Goal:** prove the trigger never fires zero times or more than once per row, and that the audit row is complete (not partial).

| # | Test | Setup | Expected result |
|---|---|---|---|
| 1.1 | Single direct insert → exactly 1 audit row | `service_role` inserts one `adjustment` row | `count(*)` in `audit_logs` for `entity_type='ledger_entries' and entity_id=<that row's id>` equals exactly 1 |
| 1.2 | Single function-originated insert → exactly 1 audit row per ledger row created | Call `apply_payment()` on an order with one line (creates `sale_gross`, `marketplace_fee`, `fx_cost`, `payment_fee` — 4 ledger rows) | Exactly 4 `ledger_entries` audit rows, one per ledger row id, each with matching `entity_id` |
| 1.3 | Audit row carries the full inserted data | Insert a ledger row with every optional column populated (`order_id`, `payment_id`, `withdrawal_id`, `memo`) | `audit_logs.new_data` for that row contains all of: `entry_type`, `amount_usdt`, `seller_id`, `source`, and whichever of `order_id`/`payment_id`/`withdrawal_id` was set, plus `memo` if present — nothing silently dropped |
| 1.4 | Bulk insert via a single multi-row statement (if the schema ever allows it) | `insert into ledger_entries (...) values (...), (...), (...)` as `service_role` (3 rows in 1 statement) | Exactly 3 audit rows, not 1 (row-level trigger, not statement-level) — this specifically guards against a future accidental switch to a statement-level trigger |
| 1.5 | A failed/rolled-back insert produces zero audit rows | Attempt an insert that violates an existing CHECK constraint (e.g. `ledger_entries_check`, negative `sale_gross`) | 0 new audit rows (the whole transaction, including the trigger's own insert, rolls back — nothing to additionally verify beyond "the row never existed") |

---

## 2. No duplicate audit rows

**Goal:** prove the "exactly one" guarantee in Section 1 isn't accidentally satisfied by two rows that happen to cancel out in a naive count, and that no code path creates a second row for the same ledger insert under any of the existing money functions.

| # | Test | Setup | Expected result |
|---|---|---|---|
| 2.1 | Full `apply_payment` cycle produces no extra rows beyond the ledger-row count | Baseline count of audit rows before; run `apply_payment()` once; count after, broken down by `entity_type` | Delta for `entity_type='ledger_entries'` equals exactly the number of ledger rows that function inserted (no more); delta for `entity_type='payments'` equals exactly 1 (the existing `payments` audit trigger, unaffected by this change) — the two are additive, not duplicated against each other |
| 2.2 | Replay of an already-applied payment produces zero new ledger audit rows | Call `apply_payment()` twice with the same provider event | Second call returns `result: 'replayed'` (existing behavior) and inserts 0 new `ledger_entries` rows and therefore 0 new `ledger_entries` audit rows |
| 2.3 | `request_withdrawal` idempotent replay (8x simultaneous, same key — reuses existing concurrency test C3b) | 8 parallel callers, same idempotency key | Exactly 1 `withdrawal_hold` ledger row is ever inserted (existing guarantee), and therefore exactly 1 `ledger_entries` audit row for it — not 8, not 0 |
| 2.4 | `via_function` tag does not cause row suppression under concurrency | Run concurrency scenario C1 (same payment event delivered 12x simultaneously) with the new trigger active | Exactly 1 `applied` outcome (existing C1 guarantee, unchanged) and the audit-row count for the resulting ledger rows matches exactly the ledger rows actually inserted — confirms the classification tag never interacts with the idempotency logic to accidentally skip a row |

---

## 3. Fail-closed behaviour if audit insertion fails

**Goal:** per the design's "every insert always produces exactly one audit row" rule (Section 4.6), the money-moving insert must **not** succeed silently if its audit row cannot be written. This is the test area most likely to surface a design gap, since it is not yet specified in Section 4.6 what happens on audit-insert failure — flagging that explicitly below rather than assuming an answer.

| # | Test | Setup | Expected result |
|---|---|---|---|
| 3.1 | Audit table temporarily unwritable (e.g. a disk-full or constraint-violation simulation on `audit_logs` itself, done via a test-only broken constraint) causes the whole transaction to fail | Force the `audit_logs` insert inside the trigger to raise (e.g. temporarily add a failing CHECK constraint in the test fixture only, never in the real schema) | The **entire transaction rolls back** — no `ledger_entries` row is left committed without its audit row. This is the fail-closed requirement; if instead the ledger row commits while the audit insert is swallowed (e.g. by an exception handler inside the trigger), that is a **test failure** and a design defect to report back before implementation proceeds |
| 3.2 | No silent exception-swallowing inside the trigger | Code-review check (not a runtime test): confirm the trigger function contains no `exception when others then null`-style handler around its own `insert into audit_logs` | Pass/fail is a design-review checklist item, to be re-run against the actual trigger source once written, before it is accepted |
| 3.3 | `audit_logs_guard`'s existing immutability protections do not interfere with the INSERT path | Insert a normal ledger row as `service_role` with no maintenance flag set | Succeeds normally (the guard only restricts UPDATE/DELETE, confirmed by existing tests) — this is a regression check that the new trigger doesn't accidentally trip the existing guard on the insert side |

**Open design question to flag for the next design-review pass (not a test I can define without an answer):** should the `zz_audit_ledger_entries` trigger be `BEFORE INSERT` (so a failure prevents the row from ever being written) or `AFTER INSERT` (so a failure has to roll back an already-attempted write)? Both achieve "fail-closed" inside one transaction, but `BEFORE` is the more conservative choice and matches `audit_sanitize`'s existing pattern in `010_audit_logs.sql`. I am noting this as something to settle in the design, not deciding it here.

---

## 4. Direct and function-originated INSERT coverage

**Goal:** confirm the `metadata.via_function` classification is accurate in both directions, matching Section 4.6's clarified rule exactly (classification only, never suppression).

| # | Test | Setup | Expected result |
|---|---|---|---|
| 4.1 | Direct `service_role` insert → `via_function` is `NULL` | `service_role` inserts an `adjustment` row with no prior `set_config('wcofs.via_function', ...)` in the transaction | `metadata.via_function` is `NULL` (or key absent) in the resulting audit row; `new_data` is still fully populated (not an empty/stub row) |
| 4.2 | `apply_payment` → `via_function = 'apply_payment'` | Normal payment application | Every `ledger_entries` audit row created in that call has `metadata.via_function = 'apply_payment'` |
| 4.3 | `apply_refund` → `via_function = 'apply_refund'` | Normal refund | Same pattern, function name `apply_refund` |
| 4.4 | `request_withdrawal` → `via_function = 'request_withdrawal'` | Normal withdrawal request (hold row) | Same pattern |
| 4.5 | `review_withdrawal` → `via_function = 'review_withdrawal'` | Approve/reject (release row) | Same pattern |
| 4.6 | `place_order` → `via_function = 'place_order'` (if that function writes ledger rows — to be confirmed against the actual function body; if it does not, this row is N/A and should be removed from the final spec) | Normal order placement | Confirm via code reading whether `place_order` touches `ledger_entries` at all before writing this test; do not assume |
| 4.7 | `expire_unpaid_orders` → `via_function = 'expire_unpaid_orders'` (same caveat as 4.6 — confirm whether this function writes ledger rows before finalizing the test) | Expiry sweep | As above |
| 4.8 | The `via_function` setting does not leak across transactions or sessions | Set `wcofs.via_function` in one transaction, commit, start a fresh transaction/session, insert a ledger row directly | `via_function` is `NULL` in the new transaction — confirms the setting is transaction-local (`set_config(..., true)` with `is_local = true`) and does not persist as a session default that could mislabel an unrelated direct write as function-originated |
| 4.9 | A money function that does NOT set `via_function` before inserting (a hypothetical future function, or a bug in an existing one) still produces a fully populated audit row with `via_function = NULL` | Simulate by calling a stub insert without the `set_config` call | Confirms the classification degrades safely to "looks direct" rather than crashing or omitting data when a function forgets to tag itself — this is a defense-in-depth test for future code changes, not a statement about the current functions |

---

## 5. Privileged-role and trigger-bypass tests

**Goal:** confirm no role, including `service_role` and the table owner, can insert into `ledger_entries` while bypassing the new trigger, and that the trigger's own insert into `audit_logs` is itself subject to the existing immutability/role rules (not a backdoor).

| # | Test | Setup | Expected result |
|---|---|---|---|
| 5.1 | `service_role` cannot disable the trigger | Attempt `ALTER TABLE ledger_entries DISABLE TRIGGER zz_audit_ledger_entries` as `service_role` | Blocked (`service_role` is not the table owner in the real deployment; on the scratch cluster, which runs as superuser throughout per the known limitation in `REPORT.md` Section 3, this specific sub-test can only be partially verified — flagged here, not glossed over) |
| 5.2 | `authenticated` cannot insert into `ledger_entries` at all (existing behavior, regression check) | Attempt insert as `authenticated` | Blocked at the GRANT level (existing, unrelated to this patch — confirms the new trigger doesn't accidentally loosen table-level privileges) |
| 5.3 | The money functions (SECURITY DEFINER) can still insert and are still audited | Re-run the full existing functional suite's payment/refund/withdrawal sections (already 183 checks) with the new trigger installed | All existing checks continue to pass — the new trigger must be additive, not a regression |
| 5.4 | The trigger's own write to `audit_logs` goes through `audit_sanitize` (the existing BEFORE INSERT trigger on `audit_logs`) like any other audit row | Insert a ledger row with a `memo` value containing a redaction-pattern key name (e.g. a memo string that happens to contain `"token":"x"` as literal text, to test the redaction path specifically via this new trigger's write) | The resulting `audit_logs.new_data` has that value redacted exactly as any other audit row would (see Section 6) — confirms the new trigger does not bypass the existing sanitize/redact pipeline by inserting directly in some other way |
| 5.5 | No role can UPDATE or DELETE a `ledger_entries` audit row, including via the maintenance flag without also matching retention rules | Attempt UPDATE/DELETE as `service_role` and as the table owner, with and without `wcofs.audit_maintenance = 'on'` | Identical behavior to the 17 existing audited tables (already tested): blocked outside the retention path, retention path still enforces its date floors |

---

## 6. Sensitive-data redaction

**Goal:** confirm the new trigger's audit rows go through the same redaction as every other table, and specifically that `ledger_entries` columns do not themselves carry secrets (per the design's Section 4.3, no new redaction rule was proposed because none of the columns match the existing key-name patterns) — this section tests that assumption rather than re-asserting it.

| # | Test | Setup | Expected result |
|---|---|---|---|
| 6.1 | Normal ledger row contains no fields matching redaction patterns | Insert a normal `adjustment` row with a plain-text memo (e.g. `"manual correction, see ticket #123"`) | `audit_logs.new_data` shows the memo in full, unredacted — confirms ordinary business text is not over-redacted |
| 6.2 | A memo that happens to contain a redaction-pattern substring is still redacted (defense in depth, same as 5.4) | Memo value is a JSON-like string containing `"password":"x"` embedded as the memo's literal text, or (more realistically) an admin pastes a value containing something like `api_key=...` into the memo field by mistake | If the memo column itself is stored as plain `text` (not JSONB), confirm whether `audit_redact()` — which is designed for recursive JSONB redaction — applies to a flat text column at all. **This may reveal a gap**: pattern-based redaction as designed operates on JSON keys, and a `text` memo field's content is not structured as key/value pairs, so a secret accidentally pasted into a memo as freeform text would NOT be caught by the existing `audit_redact()` mechanism. This test's purpose is to surface that boundary explicitly, not to assume the existing redaction covers it — worth flagging back to the design before implementation, since the ledger audit trigger is the first case where this gap would plausibly matter (memos are the one freeform text column going into the new audit rows) |
| 6.3 | No `ledger_entries` column that should never appear unredacted does appear unredacted | Confirm by schema inspection (not a data test) that none of `entry_type`, `amount_usdt`, `seller_id`, `source`, `order_id`, `payment_id`, `withdrawal_id` are secret-like; all are safe to log in full as the design states | Schema-review checklist item, re-confirmed against the actual `ledger_entries` DDL at implementation time |

---

## 7. Audit immutability and access restrictions

**Goal:** confirm the new rows inherit the existing, already-tested immutability and access model with no special-casing.

| # | Test | Setup | Expected result |
|---|---|---|---|
| 7.1 | Only `super_admin` can SELECT the new rows | Query `audit_logs where entity_type='ledger_entries'` as `anon`, `authenticated`, `finance_reviewer`, `super_admin` | `anon`/`authenticated` denied at the grant level (existing); `finance_reviewer` reads 0 rows (existing RLS, already tested for the table generally); `super_admin` reads all — matches `REPORT.md`'s existing confirmed behavior, now re-verified to include this table's rows specifically |
| 7.2 | No UPDATE/DELETE without the maintenance flag | As Section 5.5 | Blocked |
| 7.3 | TRUNCATE blocked unconditionally | Attempt `TRUNCATE audit_logs` as `service_role` and as owner | Blocked (existing, unconditional — already tested generally; re-confirm it still holds with the new rows present, as a regression check, not because the mechanism is table-specific) |
| 7.4 | Retention/anonymization correctly processes the new rows | Backdate a `ledger_entries`-sourced audit row past the 30-day anonymize floor and the 365-day delete floor, run `audit_apply_retention()` | Anonymized row has `actor_id`, `old_data`, `new_data`, `metadata` emptied (including `via_function`, since it lives inside `metadata`) and `anonymized_at` set; the 365-day-old row is deleted — matches existing retention behavior exactly, now re-verified for this table's rows |
| 7.5 | Trigger count assertion updated | Existing functional test asserts exactly 17 `zz_audit_*` triggers | Must be updated to 18 once this trigger exists (flagged here so the existing assertion in `tests/01_functional.sql` is not silently left stale when implementation happens — this is a note for whoever updates the test file, not something I am changing now) |

---

## Summary of open items surfaced by writing this spec (for your review, not decided here)

1. **Fail-closed mechanics (Section 3) need a design answer**, not just a test: should the trigger be `BEFORE INSERT` or `AFTER INSERT`, and does the design assume no exception-handler ever swallows an audit-insert failure? I recommend `BEFORE INSERT`, matching the existing `audit_sanitize` pattern, but this is a recommendation, not something I've implemented.
2. **Memo-field redaction gap (Section 6.2)**: the existing `audit_redact()` is JSONB-key-pattern-based; a plain `text` memo column is not structured that way, so a secret pasted into a memo as freeform text may not be caught. This is worth a design decision (e.g., apply a regex-based scrub to the memo string itself, separate from the JSONB redaction path) before implementation, not something this spec can resolve on its own.
3. **Whether `place_order` and `expire_unpaid_orders` write to `ledger_entries` at all (Section 4.6/4.7)** needs to be confirmed by reading those function bodies before finalizing tests 4.6-4.7 — I have not assumed an answer.
4. **Trigger-disable test (5.1)** can only be partially verified on the scratch cluster, since it runs as superuser throughout (a known, already-documented limitation) — real verification needs a Supabase staging environment per the existing recommendation in `REMEDIATION_PLAN.md`.

Nothing above has been implemented. This document exists so the test plan can be reviewed and corrected before any SQL is written, in line with the design approved so far.
