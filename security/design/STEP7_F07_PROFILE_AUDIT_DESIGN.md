# WCOFS — F-07: profile audit and privacy — design & test specification

**Status: design and test specification only. No SQL written, no migration created, no file changed, nothing run against any database, scratch or Supabase.**

## Root cause (confirmed by test, `REPORT.md`)
The existing `profiles` UPDATE audit trigger deliberately logs only `account_status` changes, with no other column — this is confirmed-correct, minimal-PII design, not a defect. The residual gap, already identified under F-04 and carried here because F-07 is specifically about profiles: `profiles` INSERT and DELETE produce no audit row at all.

## Relationship to F-04 — not a separate implementation, a shared one
This finding's technical content is identical to Section 4.4 of `STEP2_F04_AUDIT_HARDENING_DESIGN.md` (D-6 there), which is **already approved at the design level** with implementation explicitly **blocked pending your confirmation of privacy policy and retention requirements** — restated here, not re-decided:
- Design: log only `entity_id` (user id) and event type (`profiles.insert`/`profiles.delete`); never `display_name`, `country_code`, `preferred_currency`, or any other profile column; the trigger body constructs this fixed payload directly rather than passing the row through generic redaction, so PII cannot enter the row by a redaction-pattern miss.
- **Gating condition, unchanged:** implementation stays blocked until you confirm privacy policy and retention requirements. Nothing in this document, or in the master-prompt/consolidated-instructions documents you've since sent, has supplied that confirmation, so the gate remains closed.

## Tables/functions affected (if and when unblocked)
Two new triggers: `zz_audit_profiles_insert`, `zz_audit_profiles_delete` on `public.profiles`, each writing a fixed, minimal payload (not the generic `audit_row_change`).

## Security and business impact
Closes a lifecycle-traceability gap (account creation/deletion leaves no application-level record today) without creating a new personal-data exposure, since the design is id-only by construction. Supports `audit_anonymize_user()`'s existing guarantee (already tested) with no additional work needed, since there is no personal data in these rows to anonymize beyond the actor id, which the existing anonymization path already handles for every other audited table.

## Test specification (ready to run once/if unblocked — not run now)
1. Insert a new profile → exactly one `profiles.insert` audit row, containing only `entity_id` and the event type — explicit column-list assertion that `display_name`/`country_code`/`preferred_currency` keys are absent, not merely that they're null.
2. Delete a profile → exactly one `profiles.delete` audit row, same minimal shape.
3. The existing `account_status`-only UPDATE audit behavior is unaffected (regression against the existing, already-passing test).
4. `audit_anonymize_user()` run against a user with insert/delete audit rows present: confirm no new code path is needed, since there is no personal data in these specific rows to anonymize beyond what the function already clears for every table (actor_id) — a negative test (confirming nothing *changes* about that function) rather than a new behavior to verify.
5. Retention floors (30/365 days) apply to these rows identically to every other audited table — regression, not new logic.
6. Trigger-count regression: the existing assertion of trigger count in `tests/01_functional.sql` needs updating once this (and any other F-04 items) are implemented — noted here so it isn't silently stale, not changed now.

## Risks and limitations
Entirely gated on the open privacy/retention question already flagged under F-04 — this document adds nothing new on that front, it only confirms F-07's content is the same item and does not introduce a second, parallel design that could drift from the F-04 one if changed independently later.
