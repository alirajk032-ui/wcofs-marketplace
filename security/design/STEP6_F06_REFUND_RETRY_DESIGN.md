# WCOFS — F-06: refund-before-payment retry and webhook reliability — design & test specification

**Status: design and test specification only. No SQL written, no migration created, no file changed, nothing run against any database, scratch or Supabase.**

## Root cause (confirmed by test, `REPORT.md`/concurrency C8)
`apply_refund()` correctly raises a retryable error ("payment not found... retry after the payment event has been applied") when a refund event arrives before its matching payment event — this is **correct database behavior**, not a defect. The actual risk is entirely in the **backend webhook worker**, which does not exist in this session (confirmed: no repository, no backend code found). If that worker ever drops a failed event instead of retrying it, a refund could be silently never applied while the customer believes they were refunded.

## Design — backend-side (no SQL required for the core fix)
- The webhook worker (not yet built) must: store every signed provider event in `payment_provider_events` **before** attempting to apply it (already the existing contract — `apply_payment`/`apply_refund` read from this table, they don't take the raw webhook payload directly); on a retryable error (specifically the "payment not found, retry" error — distinguishable by its error code/message from a genuinely invalid event), re-queue with backoff rather than discard; after N retries or T minutes, mark the event `dead_letter` and alert.
- **Database-side support this implies** (new, small, additive — not yet built, pending your approval): a `retry_count`, `next_retry_at`, `dead_lettered_at` set of columns on `payment_provider_events`, since that table already exists and is append-only with one controlled purge path (its guard needs reviewing before adding mutable retry-state columns, since "append-only" and "the worker updates a retry counter" are in tension — **flagged as a specific design tension, not resolved here**: a plausible resolution is a **separate** `payment_provider_event_retries` table that does carry mutable state, leaving `payment_provider_events` itself untouched and genuinely append-only, which avoids reopening its immutability guarantee).
- Partial refunds remain out of scope by existing design (`apply_refund` rejects them with error code `0A000`, tested) — if your payment provider can actually send partial refunds, that is a separate business-rule question (what should happen) that I am not answering by assumption.

## Tables/functions affected
Possibly a new `payment_provider_event_retries` table (not `payment_provider_events` itself, to preserve its existing immutability); no change to `apply_payment`/`apply_refund` logic itself, which is already correct.

## Security and business impact
Prevents a refund that is accepted by the payment provider from being silently lost on the WCOFS side (a direct financial/reputational risk: customer refunded by the provider, seller never debited). No change to the existing, already-tested fraud/duplicate protections.

## Test specification
1. **Backend integration test (not a database test — flagged as needing the worker to exist first):** deliver a refund event before its payment event; confirm the worker retries rather than discards; deliver the payment event; confirm the retried refund now succeeds and the ledger nets to zero (extends existing C7/C8 database-level tests, which already confirm the database side is correct).
2. **Dead-letter test:** a refund event for a payment that never arrives exhausts its retry budget and is marked `dead_lettered` with an alert fired — exact retry count/time window is **D-10 in the consolidated package**, not assumed here.
3. **Idempotency under reordering (database-level, already covered):** re-run existing C7 (same refund event 8x simultaneously) and C8 (payment/refund race) after any schema addition, to confirm the new retry-state columns/table don't interact badly with the existing idempotency guarantees — regression, not new behavior.
4. If the `payment_provider_event_retries` table is built: confirm it does not weaken `payment_provider_events`' existing append-only guarantee (a new table alongside it, not a loosening of the original table's guard).

## Risks and limitations
The core of this finding lives entirely in backend code I have not seen and cannot test from here. The retry-window and alerting policy (D-10) is an operational decision requiring your input, not a technical one I can derive. The "distinguish retryable vs. genuinely invalid event" logic depends on the exact error codes `apply_payment`/`apply_refund` raise — these exist today and are stable (confirmed: `errcode` values used consistently across the test suite), so the worker can match on them, but the worker itself is unbuilt.
