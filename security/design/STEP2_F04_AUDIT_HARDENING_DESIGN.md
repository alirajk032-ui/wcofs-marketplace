# WCOFS — Step 2/3: F-04 Audit Hardening — Design & Security Review (updated)

**Status: design and review only. No SQL written. No migration created. No file changed. Nothing run against any database, scratch or Supabase.**

This elaborates finding F-04 from `REPORT.md` / `REMEDIATION_PLAN.md` into an implementation design, for your approval before any SQL is written.

## Decisions received and applied in this revision

- **D-8 (exchange rate audit scope):** every `exchange_rate_snapshots` INSERT is audited from the first phase — not only anomalous ones. No secret or unneeded personal data goes into the audit row. Refinement to an anomaly-only subset, if wanted, is deferred until after the scratch-PostgreSQL load test in Section 7 produces numbers.
- **D-6 (profile create/delete audit):** a limited, metadata-only design is approved **for the design only**. It must store no name, email, phone, address, or any other profile content — id and event type only. **Implementation (writing or running the SQL) stays unapproved until privacy policy and retention requirements are confirmed.** Nothing in this document authorizes building it yet.

Sections 4.2 and 4.4 below are rewritten to reflect these two decisions; everything else in the design is unchanged from the prior revision.

---

## 1. Tables and functions involved

**Existing audit infrastructure (010_audit_logs.sql v3, confirmed present by reading the file):**
- Table `public.audit_logs` (append-only; `actor_id`, `actor_role`, `source`, `action`, `entity_type`, `entity_id`, `old_data`, `new_data`, `metadata`, `anonymized_at`).
- `private.audit_redact(jsonb, depth)` — recursive key-based redaction, tested working.
- `private.audit_sanitize()` — BEFORE INSERT trigger, redacts and stamps `actor_role`.
- `private.audit_row_change()` — generic UPDATE/INSERT row-diff writer used by the 17 `zz_audit_*` triggers.
- `private.audit_logs_guard()` — blocks all UPDATE/DELETE except the maintenance-flagged retention path.
- Retention: `audit_retention_settings`, `audit_apply_retention()`, `audit_anonymize_user()`.

**17 existing triggers** (confirmed by grep, current file): profiles, admin_roles, seller_applications, sellers, categories, products, orders, payments, payment_provider_events, platform_settings, withdrawal_network_fees, payout_methods, seller_payout_accounts, withdrawal_requests, audit_retention_settings, payment_exceptions, order_expiry_settings.

**Tables with NO audit trigger today (confirmed by probe tests in `tests/03_probes.sql`, all ALLOWED with audit_rows=0):**
- `currencies` (UPDATE, DELETE)
- `exchange_rate_snapshots` (INSERT)
- `fx_quotes` (INSERT)
- `order_items` (INSERT outside of `place_order`'s own order-insert path)
- `ledger_entries` (any INSERT, including direct service_role writes — `adjustment` and even a fabricated `sale_gross`)
- `profiles` (INSERT, DELETE — only the UPDATE of `account_status` is captured today, and only that one column)

---

## 2. Current audit coverage (as tested, not assumed)

| Table | INSERT audited? | UPDATE audited? | DELETE audited? | Note |
|---|---|---|---|---|
| orders, payments, sellers, products, seller_payout_accounts, payout_methods, platform_settings, admin_roles, seller_applications, categories, withdrawal_requests, withdrawal_network_fees, payment_provider_events, payment_exceptions, order_expiry_settings, audit_retention_settings | Yes | Yes | Yes (blocked anyway by guards, but logged on the attempt where relevant) | Working as designed |
| profiles | **No** | Only `account_status`, only that one key | **No** | Deliberate minimal design (tested, confirmed) |
| currencies | **No** | **No** | **No** | Gap |
| exchange_rate_snapshots | **No** | n/a (immutable by guard) | n/a (blocked by guard) | Gap on INSERT |
| fx_quotes | **No** | n/a (immutable) | n/a (blocked) | Gap on INSERT |
| order_items | **No** | n/a (immutable) | n/a (blocked) | Gap on INSERT |
| ledger_entries | **No** | n/a (blocked) | n/a (blocked) | Gap on INSERT — most sensitive gap |

---

## 3. Gaps, ranked

1. **`ledger_entries` INSERT unaudited (highest).** Any row — including a direct `service_role` `adjustment` or forged `sale_gross` — leaves no trace of who/what posted it. This is the gap that most directly compounds F-02 (service_role can write money tables): if F-02 is ever bypassed or the key leaks, there would be no record. Closing this gap does not stop the write, only guarantees it is seen.
2. **`exchange_rate_snapshots` INSERT unaudited.** A forged "live" rate silently changes pricing/payouts for every order and withdrawal that reads it afterward; no trace of who inserted it or when.
3. **`currencies` UPDATE/DELETE unaudited.** `minor_digits` drives every money-minor-unit calculation sitewide; a silent change is a quiet, sitewide bug or attack with no record.
4. **`profiles` INSERT/DELETE unaudited.** Lower severity (account creation/deletion already exists in `auth.users`, which Supabase itself logs at the Auth layer, outside what I can see here), but still a gap in this application's own audit trail.
5. **`fx_quotes` / `order_items` INSERT unaudited (lowest).** Both are effectively a function of `orders` (already audited) — a quote or line item appearing without a matching audited order is itself a signal, so the marginal value of logging every quote/line directly is lower, but not zero (a quote could be created and never used, or an order_item inserted directly bypassing `place_order`).

---

## 4. Proposed design (per your 7 checkpoints)

### 4.1 Currency change audit
- Add `currencies` to the standard `zz_audit_*` pattern (INSERT/UPDATE/DELETE via `private.audit_row_change`), same as `categories`/`payout_methods` today.
- No new redaction rules needed — no secret-like keys in this table.
- Low volume table (a handful of currencies), so no noise concern.

### 4.2 Exchange rate / snapshot change audit — DECIDED (D-8)
- Add `exchange_rate_snapshots` INSERT audit (table is immutable after insert by existing guard, so UPDATE/DELETE triggers are unnecessary — the guard already blocks those, and an attempt itself would be worth logging as a security event, see 4.6).
- **Decision D-8: option (a) — audit every insert, unconditionally, from the first phase.** No anomaly filter, no "unusual rate" threshold logic. Rely on the existing retention floors (30/365 days, already tested) to bound storage.
- Captured fields: `quote_currency`, `units_per_usdt`, `source`, `is_live`, `fetched_at`, `valid_until`. None of these are secret or personal data, so no redaction is needed for this table — consistent with your instruction that audit rows carry no secret or unneeded personal data (there is none to begin with here).
- Refinement path (explicitly deferred, not decided now): after the Section 7 load test shows real insert volume and overhead with every-row auditing, you may choose to move to an anomaly-only subset (e.g. flag `units_per_usdt` outside a configured sane range, or `source` not in an allowlist) as a later, separate decision. Nothing in this design assumes that refinement will happen, and nothing is built toward it yet beyond noting it as a future option.

### 4.3 Admin ledger adjustment audit
- Every `ledger_entries` INSERT gets an audit row (the one case among "append-only ledger-style tables" that is *not yet* audited — `withdrawal_status_history`, by contrast, already has `source`/`actor_id` columns of its own and is covered by being written exclusively through audited functions).
- Capture: `entry_type`, `amount_usdt`, `seller_id`, `source`, `memo`, and whichever of `order_id`/`payment_id`/`withdrawal_id` is non-null — but **not** raw amounts beyond what's needed to reconstruct accountability (amounts are not secrets, so no redaction needed there).
- Distinguish **function-originated** rows (from `apply_payment`, `apply_refund`, `request_withdrawal`, `review_withdrawal` — all already SECURITY DEFINER, already indirectly traceable via the payment/withdrawal audit trail) from **direct** rows (any insert not accompanied by, in the same transaction, a call to one of those functions). See 4.6 for how to mark this without SQL changes to the functions themselves.

### 4.4 Profile create/delete, limited audit — DESIGN APPROVED, IMPLEMENTATION NOT AUTHORIZED (D-6)
- Add INSERT and DELETE triggers for `profiles`, logging **only**: `entity_id` (the user id) and the event type (`profiles.insert` / `profiles.delete`). Nothing else.
- Per your instruction, explicitly **excluded** from `new_data`/`old_data` for these two events: `display_name`, `country_code`, `preferred_currency`, or any other profile column — no name, email, phone, address, or other profile content of any kind. This is stricter than "redact the usual secret-like keys" (section 4.5's pattern-based redaction): here, the trigger body itself constructs a fixed, hard-coded payload containing only the id and event type, rather than passing the row through the generic `audit_row_change`/redaction path at all. This avoids depending on key-name pattern matching to keep PII out — the new/old row data is simply never put into the JSON in the first place.
- This keeps `audit_anonymize_user()` fully effective: there is no personal data in these rows to begin with, so anonymizing `actor_id` (already done for existing rows) fully satisfies deletion/anonymization obligations for this table's audit trail.
- **Gating condition, per your instruction: this design is approved on paper only. No SQL for this trigger will be written, and it will not be implemented, scratch-tested, or proposed for a migration, until you separately confirm that privacy policy and retention requirements have been checked.** This is tracked as an explicit precondition, not a formality — Sections 4.1–4.3 and 4.5–4.7 proceed independently and do not depend on this one being unblocked.

### 4.5 Secret and personal-data redaction in new audit rows
- Reuse `private.audit_redact()` unchanged — it already redacts by key-name pattern (password, token, secret, card number, etc.) recursively through nested JSON, which was tested and passed.
- None of the five new/changed tables (`currencies`, `exchange_rate_snapshots`, `fx_quotes`, `order_items`, `ledger_entries`) contain columns matching the existing redaction key list, so no new redaction rule is needed for them.
- `profiles` INSERT/DELETE as designed in 4.4 carries no personal-data columns at all (by design, not by redaction), so redaction is moot for those two events specifically.
- No change needed to `private.audit_redact()` itself.

### 4.6 Avoiding duplicate / unnecessary audit noise — clarified: `via_function` is metadata only, never a suppression mechanism

**Hard rule, restated so it cannot be misread: every single `ledger_entries` INSERT always produces exactly one audit row. There is no code path, function-originated or direct, in which an insert is skipped, merged away, replaced, or left unaudited. `via_function` changes what one field inside that row says; it never changes whether the row is written.**

Three mechanisms, additive, no behavior change to existing triggers:

1. **Function-vs-direct marker — classification only, not a gate.** Add a transaction-local setting (e.g. `set_config('wcofs.via_function', '<function name>', true)`) set at the top of each money function (`apply_payment`, `apply_refund`, `request_withdrawal`, `review_withdrawal`, `place_order`, `expire_unpaid_orders`) immediately before it writes to `ledger_entries`. The new `zz_audit_ledger_entries` trigger fires on **every** INSERT without exception, and reads this setting purely to fill in one metadata field:
   - **Function-originated INSERT:** the trigger writes the audit row as normal (full `new_data` for the ledger row — entry_type, amount, seller_id, source, memo, and the relevant order/payment/withdrawal id) and sets `metadata.via_function` to the function's name (e.g. `'apply_payment'`).
   - **Direct INSERT** (no money function set the setting in this transaction): the trigger writes the **same** audit row, with the **same** full `new_data`, and sets `metadata.via_function` to `NULL`.
   - In both cases the row written to `audit_logs` is one row, same shape, same completeness. Nothing about the write path, the data captured, or whether the trigger fires depends on this value. A prior draft of this design described the parent action's audit row (e.g. `payments.insert`) as making the ledger-row entry "a thin cross-reference, not a duplicate narrative" — that language is withdrawn: it could be read as the ledger insert being partially skipped or abbreviated when function-originated, which is not the design. The ledger-row audit entry is always complete; `via_function` only adds a classification tag on top of it, for later filtering and noise analysis (e.g. "show me only rows where `via_function IS NULL`" when investigating). It is explicitly **not** a security control — `set_config` is a session variable, not a cryptographic attestation, so a party that could insert directly into `ledger_entries` at all could in principle also set this value first; the audit row's core fields (that the insert happened, with what data, at what time) remain trustworthy regardless, but the `via_function` tag itself should be read as a hint, not proof.
2. **No audit on SELECT-only or already-immutable-and-blocked paths.** `exchange_rate_snapshots`/`fx_quotes`/`order_items`/`ledger_entries` are already guarded against UPDATE/DELETE (confirmed by existing guard triggers and tests); only INSERT needs a new trigger, so there is exactly one new trigger per table, not three. This is about not adding triggers for operations that cannot happen, not about any insert being skipped.
3. **Retention does the rest.** The existing `audit_apply_retention()` (30-day anonymize / 365-day delete floors, already tested) applies uniformly to any new rows with no further design work — I am not proposing new retention rules, only reusing the existing ones. Retention is a separate, later, time-based process; it is not part of, and does not interact with, the insert-time logic above.

### 4.7 Who can read and change the new audit rows
- No change from the existing, tested design: `audit_logs` SELECT stays **super_admin only** (tested: finance_reviewer reads 0 rows, super_admin reads all). New rows from the tables above fall under the same single policy automatically — I am not proposing a separate read policy per table.
- UPDATE/DELETE stay blocked for everyone, **including the table owner**, outside the existing maintenance-flag + retention-function path (tested: even the owner cannot UPDATE/DELETE without `wcofs.audit_maintenance = 'on'`, and TRUNCATE is blocked unconditionally). No change proposed here — the existing guard already applies uniformly to all tables with a `zz_audit_*` trigger, including the new ones.

---

## 5. Proposed solution summary (if approved, this becomes the content of a future hardening migration — not written yet)

| # | Change | Risk if skipped | SQL surface (future, not written) | Status |
|---|---|---|---|---|
| 1 | `zz_audit_currencies` (I/U/D) | Silent money-math change goes unnoticed | 1 trigger + reuse of `audit_row_change` | Design approved, awaiting your go-ahead to write SQL |
| 2 | `zz_audit_exchange_rate_snapshots` (I only, every row — D-8) | Forged rate affects pricing with no trace | 1 trigger | **D-8 decided: every insert.** Awaiting your go-ahead to write SQL |
| 3 | `zz_audit_ledger_entries` (I only) + `via_function` marker in 6 money functions | Direct ledger writes (incl. by a leaked service key) untraceable | 1 trigger + small `set_config` line added near the top of each existing function body (no signature change, no behavior change) | Design approved, awaiting your go-ahead to write SQL |
| 4 | `zz_audit_profiles_insert`, `zz_audit_profiles_delete` (id + event type only, no profile content) | Account lifecycle not traceable in-app | 2 triggers, minimal custom body (not the generic `audit_row_change`, since it must never see the PII columns at all) | **D-6 decided: design approved. Implementation BLOCKED until privacy policy/retention requirements are confirmed by you.** |
| 5 (optional, lower priority) | `zz_audit_fx_quotes`, `zz_audit_order_items` (I only) | Minor — quote/line creation outside an audited order is already an anomaly in itself | 2 triggers | Not yet decided; no action needed from you unless you want it included |

Both decisions you raised are now resolved for design purposes (D-8: audit every snapshot; D-6: metadata-only design approved, implementation gated on a separate privacy confirmation). Item 5 remains open and low priority, and is not blocking anything else.

---

## 6. Security risk assessment of the proposal itself

- **What this fixes:** closes the "no evidence" gap behind F-02. Does not, by itself, stop a privileged write (that is F-02's job) — it only guarantees a record exists.
- **What this does not fix:** a compromised `service_role` key could still, in principle, also insert a *fake* `via_function` marker to disguise a direct write as function-originated, since `set_config` is just a session variable, not cryptographically tied to the function call. This is a real limitation: the marker is a **noise-reduction heuristic**, not a security control. The audit row itself (that the ledger insert happened at all, with its real `old_data`/`new_data`/timestamp) is still written and still trustworthy — only the `via_function` metadata tag inside it could be spoofed by someone with service_role access already. I am flagging this explicitly rather than presenting the marker as tamper-proof.
- **New attack surface:** none — these are read-only-to-admin, append-only, additive triggers using the same guard pattern already tested and proven for 17 other tables. No new privilege is granted to any role.
- **Performance:** additional trigger overhead on `ledger_entries` INSERT (currently the highest-frequency write path, once per order/payment/withdrawal line) and on `exchange_rate_snapshots` INSERT if rates are fetched frequently (see D-8). Needs a load test (section 7) before being called safe for real volume.
- **Privacy:** the profile insert/delete design (4.4) is deliberately minimal — id and event type only, no name/email/phone/address/profile content — to avoid *creating* a new personal-data exposure while closing a traceability gap. Per your D-6 instruction, the design is approved but implementation is explicitly gated until you confirm privacy policy and retention requirements; this document does not treat that confirmation as given.
- **Load-volume risk from D-8:** auditing every `exchange_rate_snapshots` insert (rather than only anomalies) means audit volume scales directly with how often your rate-fetch job runs. This is a deliberate, approved trade-off favoring completeness over log size at this phase; Section 7's load test is the mechanism for revisiting it with real numbers rather than guessing now.

---

## 7. How this will be tested on scratch PostgreSQL (when you approve writing the SQL)

All tests run only on the local throwaway cluster described in `wcofs_validation/README.md`, never Supabase.

1. **Gap-closure tests** — re-run the exact probes in `tests/03_probes.sql` that currently show `audit_rows=0` for currencies/exchange_rate_snapshots/ledger_entries/profiles-insert/profiles-delete; expect each to flip to `audit_rows≥1` with correct `actor_role`/`entity_type`/`entity_id`.
2. **No new PII in profile events** — assert `new_data`/`old_data` for `profiles.insert`/`profiles.delete` contain only an id-shaped payload, no `display_name`/`country_code`/`preferred_currency` keys.
3. **No redaction regression** — re-run existing redaction tests (nested object/array, case-insensitive key match) unchanged; confirm still passing.
4. **No duplicate-row inflation for function-originated writes** — run a normal `place_order` → `apply_payment` → `apply_refund` → `request_withdrawal` → `review_withdrawal` cycle and assert the *count* of new audit rows matches today's baseline plus exactly one new ledger-insert row per ledger entry (with `metadata.via_function` populated), not two or more redundant rows per business event.
5. **Direct-write flagging works** — a service_role direct `INSERT INTO ledger_entries` (the same probe currently in `tests/03_probes.sql`) produces an audit row with `metadata.via_function` **NULL**, distinguishing it from function-originated rows.
6. **Retention/anonymization still correct on the larger set** — re-run the existing retention suite (30/365-day floors, `audit_anonymize_user`) against the expanded table set; confirm trigger count assertion is updated (currently asserts exactly 17 triggers; must be updated to 17 + however many are approved) and all existing retention checks still pass.
7. **Privilege regression** — re-confirm `audit_logs` SELECT is still super_admin-only and UPDATE/DELETE still blocked for everyone including the owner, with the new tables' rows included in that same table (no new/different policy introduced).
8. **Load sanity (new)** — insert 10,000 ledger_entries and 10,000 exchange_rate_snapshots in a loop, compare wall-clock time with and without the new triggers, to surface any performance concern before deciding on D-8's option (a) vs (b).

Full suite (183 functional + 21 concurrency + probes) would be re-run afterward exactly as described in the remediation plan's closing paragraph, with results saved under `results/` and nothing hidden or marked passing without execution.

---

## 8. What I have NOT done
- No SQL file created or changed.
- No migration (012, 013, or otherwise) created.
- No trigger, function, or table actually added to any database, scratch or Supabase.
- D-8 and D-6 are now recorded as your decisions (Section "Decisions received and applied" at the top) and applied to the design text — but **recording a decision in this document is not the same as implementing it.** Nothing has been built for either item yet.
- Item 4 (`profiles` insert/delete) is additionally and explicitly gated: its design stands, but writing its SQL is not authorized until you separately confirm privacy policy and retention requirements.
- PATCH_F01 remains separate and unmerged (re-verified immediately before this update: checksums of all three original SQL files and the patch file are unchanged from Step 1).

Waiting for your approval before writing any SQL for this design, and before moving to any further step.
