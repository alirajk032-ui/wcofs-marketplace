# WCOFS — F-05: EIP-55 payout address verification — design & test specification

**Status: design and test specification only. No SQL written, no migration created, no file changed, nothing run against any database, scratch or Supabase.** Builds on `docs/EIP55_server_side_requirements.md` and `tools/eip55_reference.py` from the earlier validation pass (both already delivered; not re-derived here).

## Root cause (confirmed)
PostgreSQL has no Keccak-256, so `private.is_valid_usdt_address()` cannot verify an EIP-55 mixed-case checksum for ERC20/BEP20 addresses — it only checks `0x` + 40 hex characters and rejects the zero address. `request_withdrawal()` is callable directly by `authenticated`, so a checksum check placed only in a backend service, with no corresponding database-side gate, can be bypassed by a direct API call.

## Design — Option A (recommended, per the earlier requirements doc), elaborated into a concrete schema
- New columns on `withdrawal_requests`: `address_checksum_status` (`'not_required'` | `'pending'` | `'verified'` | `'rejected'` | `'unverifiable_lowercase'`), `address_checksum_checked_at`, `address_checksum_checked_by` (expected to be a service account identity, not a human admin, since this is a mechanical check).
- On insert (inside `request_withdrawal`, not a separate trigger, since the function already classifies network): TRC20 and `local` withdrawals get `not_required` (already fully verified in-database for TRC20, per existing tests); ERC20/BEP20 get `pending`.
- New function `set_address_checksum_status(withdrawal_id, status)` — SECURITY DEFINER, `service_role` only, callable solely by the verification job described below. Rejects transitioning a non-`pending` row (no re-verifying an already-decided one without a new withdrawal request).
- `review_withdrawal('approve', ...)` gains one additional condition: for ERC20/BEP20, `address_checksum_status` must be `'verified'`; otherwise the approval is rejected with a specific error distinguishing "still pending" from "rejected/unverifiable" so a reviewer's UI can show the right message.
- **The verification job itself is backend code, not SQL** — a scheduled or event-driven worker, outside this database, using a maintained EIP-55 library (not PL/pgSQL, not the reference script). This document does not build that worker; it specifies the contract `set_address_checksum_status` expects from it.

## Interim stopgap (if the worker isn't ready before ERC20/BEP20 withdrawals are needed)
Per the earlier design: restrict `request_withdrawal` to reject `network IN ('ERC20','BEP20')` entirely (a one-line check) until the worker exists, allowing only TRC20 and local withdrawals. This is a **decision for you**, not assumed here — flagged as D-9 in the consolidated package.

## Tables/functions affected
New columns on `withdrawal_requests`; new function `set_address_checksum_status`; one added condition inside `review_withdrawal`'s existing approval branch (not a rewrite of the function, an additional guard clause).

## Security and business impact
Prevents an unrecoverable payout to a mistyped ERC20/BEP20 address even when the withdrawal RPC is called directly, bypassing any backend-only check. Cost: ERC20/BEP20 withdrawals gain a verification-pending state and cannot be approved until the worker confirms them — an operational dependency on that worker actually running.

## Test specification
1. TRC20/local withdrawal: `address_checksum_status = 'not_required'` at creation; `review_withdrawal('approve')` proceeds exactly as today (no behavior change — regression against existing tests).
2. ERC20/BEP20 withdrawal: `address_checksum_status = 'pending'` at creation; `review_withdrawal('approve')` is **rejected** while still `pending`.
3. `set_address_checksum_status` sets `'verified'`; `review_withdrawal('approve')` now succeeds.
4. `set_address_checksum_status` sets `'rejected'` or `'unverifiable_lowercase'`; `review_withdrawal('approve')` remains rejected, with a distinguishable error from the "still pending" case.
5. `set_address_checksum_status` cannot be called by `authenticated` (including the seller who owns the withdrawal) — `service_role` only.
6. `set_address_checksum_status` cannot re-transition an already-`verified`/`rejected` row (idempotent, one decision per request).
7. Concurrency: two reviewers attempting `approve` simultaneously while the status flips from `pending` to `verified` mid-race — extends the existing concurrency harness (`tests/02_concurrency.sh` pattern) to confirm no window exists where approval succeeds on a still-pending address.
8. Reference-vs-library agreement test (backend-side, not SQL): `tools/eip55_reference.py`'s output must agree with whatever production library the worker uses, across the 4 official EIP-55 vectors plus typo/swap/case-flip/all-lowercase/all-uppercase cases (already specified in the earlier EIP-55 requirements doc; repeated here as a dependency of this design, not re-invented).

## Risks and limitations
The database trusts the worker's verdict; a compromised `service_role` key could call `set_address_checksum_status('verified', ...)` directly without real verification — this ties back to F-02's broader service_role risk and is not separately solvable at the SQL layer alone (defense-in-depth note, not a gap unique to this design). EIP-55 proves typo-freedom, not ownership; a correct but wrong-owner address is still possible and out of scope. The interim stopgap (D-9) is a business decision, not something I've applied.
