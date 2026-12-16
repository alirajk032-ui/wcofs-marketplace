# WCOFS — Consolidated Security Design & Review Package

**Prepared 2026-12-15. Design and documentation only. No SQL executed anywhere. No migration created or applied. No Supabase connection, inspection, or change made. No patch merged. No original SQL file modified. Nothing deployed.**

File checksums re-verified immediately before this package was assembled, identical to every prior report in this project:

| File | SHA-256 |
|---|---|
| `sql/wcofs_combined_001_009.sql` (v4) | `a483ec662ab90128e7ff304a2e65b8a002623438026713aad37578d6ee2f59b6` |
| `sql/010_audit_logs.sql` (v3) | `637de4a20dff46ed0dd5814fff8fee0c0e1402ec88ae9e7f1edf975543fbabcb` |
| `sql/011_business_functions.sql` (v2) | `532aba5a9f9e3084e67d7387db2811b80a44c4aaaac8ad8aa40e0a786eac19fe` |
| `patches/PATCH_F01_available_balance_holds.sql` | `228e406f23874669a717385c8f771cf50c914003fdc411b967ecf0c1d7429ca0` |

---

## 1. F-02 updated design (incorporates D-1 through D-6 and the 10 additional security requirements)
See `STEP3_F02_SERVICE_ROLE_DESIGN_v2.md` (supersedes, does not overwrite, `STEP3_F02_SERVICE_ROLE_DESIGN.md` v1, kept alongside it). Covers: request-and-approval ledger adjustments with mandatory two-person sign-off and no self-approval (D-1); evidence-backed payout verification with automatic invalidation on account change (D-2); seller suspension that blocks new orders/products but preserves fulfillment of existing paid orders (D-3); product moderation with a hard self-approval block (D-4); two-person, no-self-elevation, allowlisted role grants (D-5); and a sequencing rule that no `service_role` REVOKE happens before its replacement function exists and passes tests (D-6). All ten additional security requirements are addressed point-by-point in that document's closing section, including explicit, not-invented FX rate bounds (requirement 6) and incremental, reversible, test-gated REVOKEs only (requirement 8).

## 2. F-03 design and test specification
See `STEP4_F03_REVIEWER_ACCESS_DESIGN.md`. Root cause: `finance_reviewer` can read all orders/order lines/buyer identities via two RLS policies. Two candidate designs presented (narrow exception-only view, or scoped order visibility tied to open exceptions); **neither is implemented, because what a reviewer must see for their actual job is unanswered** and I have not guessed. Test specification covers regression of the existing "reviewer who is also a seller" checks, column-level confirmation that no buyer identity leaks through any new view, and that `review_withdrawal`/`resolve_payment_exception` are unaffected.

## 3. F-05 design and test specification
See `STEP5_F05_EIP55_DESIGN.md`. A `pending`/`verified`/`rejected`/`unverifiable_lowercase`/`not_required` status gate on ERC20/BEP20 withdrawals, set only by a backend verification job (not built here) through a `service_role`-only function, with `review_withdrawal` refusing approval until `verified`. An interim "block ERC20/BEP20 entirely until the worker exists" stopgap is offered as a decision (D-9, below), not applied. Test specification covers both networks, the worker's exclusive write path, idempotent single-decision transitions, and a concurrency check against approval racing the verification status flip.

## 4. F-06 design and test specification
See `STEP6_F06_REFUND_RETRY_DESIGN.md`. Confirms the database behavior (reject-and-retry on a refund arriving before its payment) is already correct and tested; the real risk is entirely in an unbuilt backend webhook worker. Proposes a separate, new `payment_provider_event_retries` table for retry state, specifically to avoid reopening the existing `payment_provider_events` table's tested append-only guarantee. Flags the retry window/alerting policy as a decision needed (D-10, below).

## 5. F-07 design and test specification
See `STEP7_F07_PROFILE_AUDIT_DESIGN.md`. Confirms this is the same technical item as F-04's D-6 sub-design (profile insert/delete, id-only audit rows), not a separate one — restates it here rather than risking two designs drifting apart. **Implementation remains blocked** pending your confirmation of privacy policy and retention requirements, exactly as previously stated; nothing in this package unblocks it.

## 6. F-01 patch status and outstanding review requirements
`PATCH_F01_available_balance_holds.sql`: independently reviewed against the exact originals (5 verification points: seller-row locking and fresh-balance-read ordering, concurrent-withdrawal safety under READ COMMITTED, idempotency independence, `seller_balances` view grants/RLS/`security_invoker` compatibility, function ownership/privileges/trigger compatibility — all passed, see `PATCH_F01_REVIEW_REPORT.md`). Applied only to a disposable scratch database (`wcofs_patchcheck`), never merged into any file. Results: **183/183 functional checks passed; three full concurrency runs, 21/21 passed each time**, including the exact deterministic scenario (C3c) that reproduced the original overdraw bug against the un-patched function. **Outstanding before this patch could ever be considered for merging into a corrected migration:** your explicit approval to merge; and separately, real verification against a Supabase/Postgres environment with actual role/connection-pooling behavior, which this scratch cluster cannot reproduce (documented limitation, not newly discovered).

## 7. F-04 audit design and test-spec status
Design: `STEP2_F04_AUDIT_HARDENING_DESIGN.md`, with your D-8 (audit every `exchange_rate_snapshots` insert from the start, no anomaly filter) and D-6 (profile insert/delete, id-only, implementation blocked) already incorporated. Section 4.6 was separately revised at your request to make explicit that the `via_function` metadata tag never suppresses, merges, or replaces an audit row — every `ledger_entries` insert always produces exactly one complete row, classified but never gated by that tag. Test specification: `STEP2_F04_LEDGER_AUDIT_TEST_SPEC.md`, covering all 7 categories you specified (exactly-one-row guarantee, no duplicates, fail-closed behavior on audit-insert failure, direct/function-originated coverage, privileged-role and trigger-bypass tests, sensitive-data redaction including a flagged gap around freeform `memo`-field content, and immutability/access restrictions). That spec document itself surfaced three open items requiring a design answer before implementation (BEFORE vs. AFTER INSERT trigger timing; the memo-redaction boundary; whether `place_order`/`expire_unpaid_orders` actually write to `ledger_entries` at all, to be confirmed by reading those function bodies rather than assumed) — none resolved yet, listed again in Section 8 below.

## 8. Complete security risk register

| ID | Finding | Status | Severity (from `REPORT.md`) | Blocking item |
|---|---|---|---|---|
| F-01 | Concurrent withdrawals could overdraw a seller | Patch written, independently reviewed, tested (183+3×21 passed), **not merged** | HIGH | Your approval to merge; real-environment verification |
| F-02 | `service_role` direct-write risk | Design v2 complete, incorporating all your decisions | MEDIUM-HIGH | SQL-writing approval; D-1/D-2's evidence-source and two-person-staffing assumptions; D-3's exact suspension-timing choice; D-4's resubmission-mechanism reconfirmation |
| F-03 | `finance_reviewer` reads all orders/buyers | Two design options drafted, neither chosen | MEDIUM | **What a reviewer must actually see** (unanswered) |
| F-04 | Audit coverage gaps (currencies, exchange rates, ledger inserts, profiles) | Design + test spec complete for currencies/exchange-rates/ledger; profiles sub-item blocked | MEDIUM | Privacy/retention confirmation (profiles only); 3 open trigger-mechanics questions (timing, memo redaction, which functions actually write ledger rows) |
| F-05 | No EIP-55 checksum enforcement | Design + test spec complete | MEDIUM (funds) | Backend verification worker (unbuilt, outside database scope); interim stopgap decision (D-9) |
| F-06 | Refund-before-payment retry relies on backend | Design + test spec complete; confirms DB side already correct | LOW (by design) | Backend webhook worker (unbuilt); retry/alert policy (D-10) |
| F-07 | Profile insert/delete not audited | Same item as F-04's D-6, design approved, **implementation blocked** | LOW | Privacy/retention confirmation |

## 9. Dependencies and backend API/function contracts required before implementation
- **A WCOFS backend does not exist in any form visible to this session** (no repo, no code). Per D-6, every F-02 replacement function and every F-05/F-06 backend-side piece is specified as a *contract* (function signature, expected inputs/outputs, required caller role) for a backend that still needs to be written, not as something retrofitted onto existing code.
- F-02's payout-verification design (D-2) depends on knowing which real payment/payout providers WCOFS will integrate — not yet told to me, flagged as a specific open dependency, not assumed.
- F-05's worker depends on a maintained EIP-55 library (e.g., viem/ethers) in whatever language the backend is written in — language/framework not yet chosen in this conversation.
- F-06's worker depends on the payment provider's actual webhook delivery/retry semantics, which vary per provider and are not yet chosen.

## 10. Exact implementation sequence, with safe testing and rollback requirements
Unchanged in shape from `REMEDIATION_PLAN.md`'s recommended order, refined with this pass's findings:
1. **F-04 (currencies, exchange-rate, ledger triggers only — profiles sub-item stays blocked)** — additive, lowest risk, gives visibility before anything is restricted. Resolve the 3 open mechanics questions first.
2. **F-02 Stage B+C (additive guards, then the new request/approval/verification functions)** — no REVOKE yet. Full regression (183+concurrency) after each new function.
3. **F-02 Stage D (REVOKEs, one table at a time)** — only once Stage C's replacement for that specific table exists and has passed its own tests; only with your separate, per-table explicit approval.
4. **F-05** — before any real ERC20/BEP20 withdrawal path is enabled; apply the interim stopgap (D-9) if the worker isn't ready in time.
5. **F-03** — once you answer what a reviewer needs to see.
6. **F-06** — backend work, can proceed in parallel with any database-side step once a webhook worker is being built.
7. **F-01 merge** — only with your explicit approval; recommended to happen early (it's the only fully tested, reviewed item) but sequencing that ahead of the others is your call, not mine to decide unilaterally.
8. **Staging verification on a real Supabase/Postgres environment** — the first point at which any of this touches anything beyond the local scratch cluster, and only with your explicit, separate approval at that time.
**Rollback for every stage:** each new table/function/trigger is additive and can be dropped independently if a regression appears; every REVOKE (Stage 3) is a single reversible GRANT away from being undone; nothing in this sequence is a one-way migration.

## 11. GitHub, Supabase, hosting, and deployment access blockers
- **GitHub:** no account linked to this session, no repository found. Blocks any version-controlled backend/frontend work and any deployment that depends on CI from a repo.
- **Supabase:** you've told me a project exists, reference `frjdawgyeqyslamrubgr`, and that older WCOFS/MyShop projects are not the target. **A Supabase MCP connector has newly appeared in this session's tool list** (visible as of this turn). Per your explicit instruction ("Do not execute anything in Supabase," listed under strictly-prohibited-without-approval), **I have not called any Supabase tool, including read-only ones**, and will not until you specifically direct me to use it — even inspection wasn't part of what this consolidated-package request asked for. Flagging its presence here rather than acting on it.
- **Hosting/deployment:** no Cloudflare Pages or other hosting connector present in this session. Blocks any public deployment.
- **Backend:** none exists (Section 9). Blocks real implementation of every design in this package until written.
- Two read-only system checks (listing environment variables for hosting/CI tokens, and `gh auth status`) were attempted in an earlier turn and refused by an automatic safety check ("Unauthorized Access" / "Undermining Oversight"); not retried since, pending you asking for either specifically.

## 12. Complete / incomplete / untested / awaiting-approval classification

| Item | Status |
|---|---|
| F-01 patch | **Written, independently reviewed, tested** (183+3×21 passed). **Awaiting your approval to merge.** Not merged. |
| F-02 design | **Complete** (v2, incorporates all your decisions). **Not implemented** — no SQL written. Awaiting your approval to begin writing SQL, plus the open sub-decisions noted in Section 8. |
| F-03 design | **Incomplete** — two options drafted, no design chosen pending your answer on reviewer scope. |
| F-04 design (currencies/exchange-rate/ledger) | **Complete.** Test spec **complete**. **Not implemented.** 3 open mechanics questions need an answer first. |
| F-04/F-07 design (profiles) | **Complete but implementation explicitly blocked** pending your privacy/retention confirmation. |
| F-05 design | **Complete.** **Not implemented** — needs a backend worker that doesn't exist yet, plus your D-9 decision on the interim stopgap. |
| F-06 design | **Complete.** **Not implemented** — needs a backend worker that doesn't exist yet, plus your D-10 decision on retry policy. |
| Full marketplace backend (buyer/seller/admin, 30 pages, payments) | **Not implemented.** No code exists. Requires GitHub + your direction on sequencing before any of it is written. |
| Deployment | **Not possible from this session** — no hosting connector, no repository. |
| "Website tested on Android / public HTTPS verified" | **Not applicable — nothing has been built or deployed to test.** |

## Decisions still needed from you (consolidated, not asked one at a time)
- **D-2 detail:** should payout verification also require a two-person request/approval split like D-1 and D-5, or is single-admin-plus-evidence sufficient? (Your instructions specified two-person only for D-1 ledger adjustments and D-5 role grants explicitly; D-2 wasn't stated either way.)
- **D-3 detail:** does the "blocks new orders" suspension check apply at order-placement time only, or also at payment time for an order placed just before suspension? (Recommended: placement-time only, not yet applied.)
- **D-9:** should ERC20/BEP20 withdrawals be blocked entirely until the EIP-55 verification worker exists, or left open with only the database-side gate (which, without the worker, would leave every such withdrawal stuck at `pending` forever — effectively blocking them anyway, but as a stuck state rather than an explicit rejection)?
- **D-10:** refund-retry window and who gets alerted on dead-letter.
- **F-02 payout-provider identity:** which real payment/payout providers will WCOFS integrate (needed to finish D-2's `provider_confirmed` branch precisely).
- **F-03:** what must a finance reviewer actually see to do their job.
- **F-04 profiles / F-07:** privacy policy and retention confirmation, still outstanding.
- **Backend technology choice** (language/framework), since none exists yet and every F-02/F-05/F-06 contract above is written generically pending that choice.
- **Supabase:** whether and when you want me to use the now-available Supabase connector for read-only inspection — not assumed, not done.

Nothing above has been executed, migrated, merged, or deployed. This package stops here for your review, per your stop condition.
