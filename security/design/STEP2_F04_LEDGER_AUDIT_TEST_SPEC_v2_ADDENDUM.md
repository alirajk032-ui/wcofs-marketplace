# Addendum to STEP2_F04_LEDGER_AUDIT_TEST_SPEC.md — open items resolved

**Status: design clarification only, based on reading the already-frozen `011_business_functions.sql` v2 (file content I already had, not a new database action). No SQL written, nothing executed.** The original spec file is kept unchanged; this addendum amends it.

Resolves the three items listed in the original spec's closing "Summary of open items":

1. **Trigger timing:** confirmed **BEFORE INSERT**. `ledger_entries`' only existing trigger (`ledger_hold_guard`) is itself BEFORE INSERT, so a new BEFORE INSERT audit trigger can reject and roll back the whole insert cleanly with no partial-trigger interaction, matching the existing `audit_sanitize` pattern on `audit_logs`. This is a confirmed design answer, not yet implemented.

2. **Memo redaction gap:** confirmed real (JSONB-key redaction cannot see into a plain `text` column). Resolved default, pending your confirmation: **omit `memo` from the audited `new_data` payload entirely**, rather than attempt a regex scrub that cannot be demonstrated reliable without a test corpus that doesn't exist. Log that a memo was present (boolean or length only, not its content) if a presence-signal is wanted.

3. **Which functions write `ledger_entries`:** confirmed by reading the function bodies — **`place_order` and `expire_unpaid_orders` do not write to `ledger_entries`.** Only `apply_payment`, `apply_refund`, `request_withdrawal`, and `review_withdrawal` do. Test spec items **4.6 and 4.7 are removed** (they tested a condition that does not occur); items 4.2–4.5 (the four functions above) remain exactly as written, since they already covered the real set correctly.

No other part of the original spec changes.
