# database/migrations/

New, separately-versioned SQL migrations building on the frozen originals
in `database/original/` and the still-unmerged patch in
`database/patches/`.

## Status: drafted, NOT executed

Both files below have been written to match the already-reviewed and
approved security designs in `security/design/`, but **neither has been
run against any database** — not Supabase, and not even the disposable
local scratch PostgreSQL cluster this project used for all earlier
testing (`wcofs_validation/`).

Why: the most recent build instructions include "No SQL execution or
Supabase access" as a standalone rule, worded as two separate
prohibitions rather than "no SQL execution against Supabase." Earlier in
this project, local-scratch-only execution was repeatedly and explicitly
distinguished from, and allowed separately from, "do not touch Supabase."
Given that ambiguity on a security/money-relevant instruction, the
conservative reading was applied: no SQL execution at all this round,
anywhere, until the project owner confirms whether local-scratch testing
(never Supabase) may continue to be used for these two files the way it
was for every earlier finding in this project.

| File | Implements | Depends on |
|---|---|---|
| `012_f02_service_role_hardening.sql` | F-02: two-person ledger adjustments, evidence-backed payout verification, seller suspend/reinstate, product moderation (no self-approval), two-person role grants | `database/original/*` (v4/v3/v2, unchanged) |
| `013_f04_audit_hardening.sql` | F-04: BEFORE INSERT ledger_entries audit trigger (exactly one row per insert, `via_function` classification only, memo omitted), currencies audit, exchange_rate_snapshots audit (D-8) | `012_f02_service_role_hardening.sql` |

## What this means for the app

Several buttons in `app/admin/*` (approve/reject a product, suspend a
seller) call SQL functions that **these files define but that do not yet
exist in any real database**. They are written against the real,
reviewed contract, not against guesses, so the moment this migration is
reviewed, approved, and executed, those buttons start working with no
code changes. Until then, calling them against a connected Supabase
project will fail with a clear `function ... does not exist` error —
by design, not a bug, so the UI isn't left looking broken without
explanation (see `app/status/page.tsx`).

## Before these are ever run, even on scratch

1. Confirm with the project owner whether "No SQL execution" in the
   latest instructions means local-scratch testing is paused too, or
   only Supabase execution is meant.
2. If scratch testing is confirmed allowed: apply after
   `database/original/*`, run the existing 183 functional + 21
   concurrency checks in `wcofs_validation/pgtest/`, and add new checks
   specific to the two-person-approval and no-self-approval rules before
   calling this validated.
3. Never apply to Supabase without a separate, explicit, per-action
   approval, per this project's standing rules.
