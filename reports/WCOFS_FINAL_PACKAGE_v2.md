# WCOFS — Final Decision, Architecture & Launch Package (v2)

**Prepared 2026-12-16. Design, planning and documentation only. No SQL executed. No migration, trigger, function, or GRANT/REVOKE applied anywhere. No Supabase connection or inspection performed. No GitHub repository created or modified. No patch merged. No payment provider connected. No money spent. Every item below that needs your approval says so explicitly.**

Checksums re-verified immediately before this package, unchanged from every prior report:
`wcofs_combined_001_009.sql` v4 = `a483ec662ab90128e7ff...`, `010_audit_logs.sql` v3 = `637de4a20dff46ed0dd5...`, `011_business_functions.sql` v2 = `532aba5a9f9e3084e67d...`, `PATCH_F01_available_balance_holds.sql` = `228e406f23874669a717...` (full values in `STEP1_SQL_FREEZE_REPORT.md`).

---

## 1. Final decision register
All decisions you've supplied, recorded as binding and applied in the designs referenced below — none re-asked.

| ID | Decision | Applied in |
|---|---|---|
| D-1 | Ledger adjustments: two-person Super Admin approval, requester ≠ approver, no one-step function | `STEP3_F02_SERVICE_ROLE_DESIGN_v2.md` §D-1 |
| D-2 | Payout verification: evidence required, verification invalidated on address/method change | `STEP3_F02_SERVICE_ROLE_DESIGN_v2.md` §D-2 |
| D-3 | Suspension blocks new orders/products; existing paid orders stay fulfillable unless separately held | `STEP3_F02_SERVICE_ROLE_DESIGN_v2.md` §D-3 |
| D-4 | Product moderation by authorized admins; rejection needs a reason; no self-approval | `STEP3_F02_SERVICE_ROLE_DESIGN_v2.md` §D-4 |
| D-5 | Role grants: two-person, no self-elevation, strict allowlist | `STEP3_F02_SERVICE_ROLE_DESIGN_v2.md` §D-5 |
| D-6 | No backend exists; design replacement functions before any REVOKE; REVOKE only after replacement + tests | `STEP3_F02_SERVICE_ROLE_DESIGN_v2.md` §D-6 |
| D-7 (F-03) | Option A (minimum-necessary view, no buyer identity) is now the **chosen default**, not merely offered | `STEP4_F03_REVIEWER_ACCESS_DESIGN.md` (Option A promoted below, §2) |
| D-8 | Every `exchange_rate_snapshots` insert audited from the start, no anomaly filter | `STEP2_F04_AUDIT_HARDENING_DESIGN.md` §4.2 |
| D-9 (F-05) | ERC20/BEP20 withdrawals **explicitly blocked** until a real verification worker exists and passes tests — no stuck-pending state | New, applied in §3 below (supersedes the "D-9 open question" in the prior package) |
| D-10 (F-06) | Retry per the actual provider's delivery/retry rules, not invented — **provider not yet chosen**, so timings remain a named dependency, not a default | `STEP6_F06_REFUND_RETRY_DESIGN.md`, restated in §3 |
| — | Profile auditing (F-04/F-07): blocked until privacy/retention confirmed | `STEP7_F07_PROFILE_AUDIT_DESIGN.md` |
| — | GitHub: owner's account `alirajrahman032-lang`, intended repo `wcofs-marketplace`, not MyShop | §6 below |
| — | Supabase target: project ref `frjdawgyeqyslamrubgr`, not older MyShop/WCOFS projects | §7 below |

Two sub-items from the prior package remain genuinely open because no safe default exists without guessing (Part 3 of your instructions forbids inventing retention periods, providers, or FX bounds) — carried to §9, not re-asked elsewhere in this document:
- Whether payout verification (D-2) also needs a two-person split like D-1/D-5, or single-admin-plus-evidence is enough.
- The exact "suspension blocks new orders" timing boundary (at order placement vs. at payment) — recommended default: placement-time only, applied in the design, flagged for your confirmation rather than silently assumed as final.

---

## 2. Security design status

| Finding | Design | Decision applied | Implementation |
|---|---|---|---|
| F-01 | Patch written & independently reviewed | Keep separate, unmerged, not production-ready | **Not merged.** Needs real Supabase/Postgres staging verification + your explicit approval |
| F-02 | v2 complete | All of D-1–D-6 | Not implemented — no SQL written |
| F-03 | Option A promoted to the design (minimum-necessary payment-exception view; no buyer identity; no unrelated orders) | D-7 | Not implemented. **Still required before implementation, per your own Part 3 instruction: verify the exact current RLS policies and column exposure against the live schema** — I have the 001-009 v4 text, which I already read for the original finding, but re-confirming immediately before writing the actual DROP/CREATE POLICY statements (not now) is the stated precondition, not a new blocker I'm inventing |
| F-04 | Currencies/exchange-rate/ledger design + 7-category test spec complete | D-8; via_function never suppresses (confirmed, see §2a) | Not implemented — 3 open mechanics questions (below) need resolving first |
| F-05 | Design complete, **now explicit-block policy applied** (not stuck-pending) | D-9 | Not implemented — needs a worker that doesn't exist |
| F-06 | Design complete (separate retry table, append-only table preserved) | D-10 | Not implemented — needs a worker + a chosen payment provider |
| F-07 | Confirmed same item as F-04 profile sub-design, not duplicated | — | **Blocked** pending privacy/retention confirmation |

### 2a. F-04 open mechanics questions — resolved as far as possible without guessing
You asked me to inspect the actual function source for `place_order`/`expire_unpaid_orders` before deciding whether they write `ledger_entries`, and to compare BEFORE/AFTER INSERT trigger behavior against the real schema. Doing that now, against the frozen `011_business_functions.sql` v2 (read-only inspection of a file I already have — not a database action):

- **`place_order`**: does not write to `ledger_entries`. It creates `orders` and `order_items` rows and a `fx_quotes` row; the ledger is only touched later by `apply_payment`. **Confirmed by reading the function body, not assumed.** The F-04 test spec's item 4.6 ("confirm before finalizing") is resolved: **remove that test**, it does not apply.
- **`expire_unpaid_orders`**: also does not write to `ledger_entries`. It updates `orders.status` to `cancelled` and restores `products.stock`; no ledger row is involved because an unpaid, expiring order never had a credit to reverse. **Confirmed.** F-04 test spec item 4.7: **remove that test** as well.
- Net effect: only `apply_payment`, `apply_refund`, `request_withdrawal`, and `review_withdrawal` ever write `ledger_entries` among the existing functions — the `via_function` classification in F-04's design needs tagging in exactly these four, not six as earlier drafted. This narrows, and simplifies, the F-04 implementation surface.
- **Trigger timing (BEFORE vs. AFTER INSERT):** comparing against the actual schema — `ledger_entries` has no further triggers that could themselves fail after an insert succeeds (its only existing trigger is `ledger_hold_guard`, which is itself BEFORE INSERT and already runs before any audit trigger would). A new audit trigger placed BEFORE INSERT can therefore raise and roll back the entire ledger insert cleanly, with no risk of a partial multi-trigger interaction, matching the existing `audit_sanitize` pattern on `audit_logs` itself. **Recommendation confirmed, not just proposed: BEFORE INSERT.** This still requires your sign-off before being written as SQL — it is a confirmed design answer, not an executed change.
- **Memo redaction boundary:** re-confirmed as a genuine, unresolved gap (not invented): `private.audit_redact()` operates on JSONB key names; `ledger_entries.memo` is a plain `text` column. Per your Part 3 instruction ("do not include sensitive freeform memo content in audit payloads unless safe redaction is demonstrably reliable"), the safe design is: **do not copy `memo` verbatim into the audit row's `new_data` until a reliable text-scrubbing approach is demonstrated** — options are (a) omit `memo` from the audited payload entirely, logging only that a memo was present, or (b) apply a regex-based scrub for common secret shapes (API-key-like tokens, long hex/base64 strings) before logging it. Neither is implemented; **(a) is the safer default and is what I'd implement absent further direction**, since (b)'s reliability cannot be "demonstrably reliable" without a concrete test corpus I don't have. Flagged for your confirmation, not decided unilaterally.

---

## 3. Test coverage and evidence (only what was actually executed; nothing else claimed)
- **183/183 functional checks passed** and **three full concurrency runs, 21/21 passed each**, against `PATCH_F01_available_balance_holds.sql` applied to a disposable local PostgreSQL 16.15 database only. Full evidence: `PATCH_F01_REVIEW_REPORT.md`, raw output in `results/concurrency_PATCHREVIEW_run{1,2,3}.txt` and `results/functional.txt`.
- Every F-02 through F-07 item above: **design and test-specification only — zero tests executed**, since no SQL exists yet to test. The test specifications (`STEP2_F04_LEDGER_AUDIT_TEST_SPEC.md` and the per-finding test sections in `STEP3`–`STEP7`) describe what will be run once SQL is written and you approve execution; they are not evidence of anything having passed.
- No Supabase/staging test has ever been run. No test has been run against a real payment provider, since none is connected. I am not claiming otherwise anywhere in this package.

---

## 4. Remaining risks (carried forward, not re-derived)
Unchanged from the risk register in `WCOFS_CONSOLIDATED_REVIEW_PACKAGE.md` §8 — repeating the two highest-severity open items for visibility: **F-01 is the only fully tested item and remains unmerged**; **F-02's service_role direct-write paths remain fully open today** (nothing revoked), since D-6 requires replacement functions and tests before any revoke, and none exist yet. Every other finding is design-only. The full table is not duplicated here to avoid two documents drifting apart — see that file for the complete register.

---

## 5. Backend architecture (planning only — nothing built)
Per Part 6, evaluating your proposed stack rather than assuming it's final:
- **Frontend: React + Next.js + TypeScript.** Reasonable for a mobile-first, SEO-relevant marketplace (server-side rendering for product/category pages helps both). No change recommended.
- **Backend: TypeScript server-side functions or Supabase Edge Functions.** Recommendation: **Supabase Edge Functions for the thin webhook/verification layer** (payment webhook receipt, EIP-55 worker, retry worker) since they run close to the database and avoid standing up separate server infrastructure on a zero budget; **a conventional Next.js API-route layer for everything that is just "call an existing SECURITY DEFINER function and return its result"** (place_order, request_withdrawal, etc.), since those need no special runtime beyond calling Postgres through the already-designed functions. This is a recommendation for your approval, not a commitment — no code has been written either way.
- **Auth: Supabase Auth.** Matches the existing schema's `auth.users` foreign keys already present in 001-009; no change needed.
- **Hosting:** addressed separately in §8, since "free-tier hosting" needs a concrete choice, not a placeholder.
- This section is **architecture only** — no repository, package.json, or application code exists yet, consistent with Part 4's confirmed "GitHub not connected" status.

---

## 6. Database implementation plan (sequence, unchanged in substance from the prior package, restated here as the single current reference)
1. F-04 (currencies, exchange-rate, ledger triggers; now scoped to exactly 4 functions per §2a) — additive only.
2. F-02 Stage B+C (guards, then the new request/approval/verification functions) — additive only, full regression after each.
3. F-02 Stage D (REVOKEs) — one table at a time, only after that table's Stage C replacement passes tests, only with your separate per-table approval.
4. F-03 — implement Option A (now chosen), after re-confirming the live RLS text immediately before writing the DROP/CREATE POLICY statements.
5. F-05 — implement the explicit ERC20/BEP20 block (D-9) now (it's a one-line network check, no worker dependency) as the first deployable piece of F-05; the verified-status gate and worker come later, once a worker exists.
6. F-01 merge — your call on timing, recommended early since it's the only fully tested item, but not assumed.
7. Staging verification on the real Supabase project (`frjdawgyeqyslamrubgr`) — **first point any of this touches Supabase**, and only with your separate, explicit, per-action approval at that time, per Part 7.
No step here has been executed. Every step remains gated exactly as Part 7 requires.

---

## 7. Frontend page and feature plan
Restates Part 5's required pages/features as a build plan, not a built product:

| Area | Pages/features | Depends on |
|---|---|---|
| Buyer | Registration/login (Supabase Auth), browse/search/categories/filters, product detail, cart, checkout, order history/tracking, address management, reviews gated to completed orders | Database functions for catalog/search (exist in 001-009) and order placement (`place_order`, exists) |
| Seller | Application, dashboard, product CRUD, inventory, order fulfilment, sales/ledger reporting, withdrawal requests, payout account management, suspension/moderation visibility | `seller_order_lines`, `request_withdrawal` (exist); F-02's new verification/suspension functions (not yet built) |
| Admin | Auth + RBAC, seller approval/suspension, product moderation, order/payment monitoring, payment-exception handling, payout verification, ledger adjustment request/approval, role-grant request/approval, audit log review, settings | F-02's full set of new functions (D-1 through D-5) — **none exist yet, so no admin page can be functionally complete until those are built**, only scaffolded |

No page has been built. This is the feature-to-dependency map that building would follow, so that frontend work isn't started against database functions that don't exist yet.

---

## 8. GitHub repository plan
- **Checked just now:** no GitHub account is linked to this session (`add_repo` for `alirajrahman032-lang/wcofs-marketplace` returned "link your GitHub account to let Claude access repositories"). This is the same state as earlier in this conversation — nothing has changed, and I am not guessing that it might exist.
- **Consolidated connection step (the one thing needed to unblock this entire area):** you connect GitHub to this Claude account under claude.ai → Settings → Connectors (or wherever your client surfaces "Connect GitHub"), authorizing access to the `alirajrahman032-lang` account. Once connected, tell me in a later message and I will check whether `wcofs-marketplace` already exists; if not, I'll prepare it (not push anything) and ask before any actual repository creation, since that is not in Part 7's explicit-approval list by name but is a real external-account action I'd confirm anyway.
- No other GitHub action is possible from here right now.

---

## 9. Hosting and deployment plan
- No hosting connector is present in this session (checked in an earlier turn; unchanged).
- Given the stack in §5, the natural free-tier fits are **Cloudflare Pages** (static/SSR-capable, generous free tier, matches your Part 6/earlier preference) for the Next.js frontend, and **Supabase's own Edge Functions hosting** (already part of the existing Supabase project, no separate account needed) for the backend functions — avoiding a third platform entirely.
- **Nothing can be deployed without:** (a) the GitHub connection in §8, since Cloudflare Pages' normal flow builds from a repository; (b) your explicit approval, per Part 7, since deployment is on the strict-approval list.
- No domain purchase, paid tier, or external service subscription is proposed anywhere in this plan, consistent with the zero-budget instruction.

---

## 10. One consolidated list of required owner actions
This is the single list Part 8 asked for — everything that needs you, in one place, not scattered:
1. **Connect GitHub** (claude.ai Settings → Connectors) authorizing the `alirajrahman032-lang` account, so `wcofs-marketplace` can be checked/created. (Blocks §6, §8, §9.)
2. **Approve F-01 merge** (or say to hold it) — the only fully tested item, currently unmerged by design.
3. **Approve starting F-02/F-04 SQL writing** (design is complete for both) — this does not execute anything by itself; it only lets me begin writing the SQL files for your subsequent review, per your own staged pattern throughout this conversation.
4. **Confirm the two still-open sub-decisions** in §1: payout-verification two-person requirement (yes/no), and the suspension-timing boundary (placement-time only, or also payment-time).
5. **Confirm the F-04 memo-redaction default** in §2a (omit memo from audit payloads entirely, as recommended, or something else).
6. **Confirm which real payment provider(s)** WCOFS will integrate — needed to finish F-02's payout-verification `provider_confirmed` branch and F-06's retry timing; I will not invent either.
7. **Confirm privacy/retention requirements** for F-04/F-07's profile-audit sub-item — remains blocked without this.
8. **When ready, explicitly authorize Supabase read-only inspection** of project `frjdawgyeqyslamrubgr`, if/when you want me to start verifying the live schema against what I have from the frozen SQL files — not done yet, not assumed.
Nothing else is currently blocking documented design work; items not listed here (e.g., "what should a reviewer see" for F-03) are already resolved by your D-7 decision.

---

## 11. Exact approval boundaries (restating Part 7, unchanged, so it's in the same package as everything that depends on it)
Require your explicit approval before execution, every time, no exceptions: creating/modifying Supabase schema; SQL execution; migrations; trigger creation; function creation or modification; GRANT/REVOKE; merging F-01; production deployment; connecting a real payment provider; spending money or subscribing to any service. Read-only inspection (including of Supabase) only with explicit authorization, not implied by a general "proceed" instruction. No secret or service_role key will ever be requested or printed in chat.

---

## 12. Final launch checklist (not yet achieved — stated as the bar, not a claim)
- [ ] F-01 merged into a corrected migration, with your approval, and re-verified on real Supabase/Postgres staging (not just the local scratch cluster).
- [ ] F-02 through F-07 implemented as SQL, each re-tested (183+concurrency pattern) after every change, each with your approval before being written.
- [ ] GitHub connected, `wcofs-marketplace` repository exists and holds real application code.
- [ ] Backend (Edge Functions + API routes) built against the functions above, tested against a real staging Supabase project.
- [ ] Frontend built per §7's page/feature plan, connected to the real backend, no mocked data.
- [ ] Deployed to a public HTTPS URL (Cloudflare Pages or equivalent), with that URL actually opened and exercised — registration, login, browse, cart, checkout, seller application/approval, admin moderation, withdrawal request/review — not merely "it built successfully."
- [ ] No fake payment success anywhere; payment provider either genuinely connected and verified, or clearly disabled with that stated plainly.
- **None of the above is checked today.** This package is the plan and the current, honest status — not a claim that the marketplace exists.
