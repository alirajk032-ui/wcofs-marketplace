# WCOFS — F-03: finance_reviewer data exposure — design & test specification

**Status: design and test specification only. No SQL written, no migration created, no file changed, nothing run against any database, scratch or Supabase.**

## Root cause (confirmed by test, `REPORT.md`)
RLS policies `orders_read` and `order_items_read` (001-009, ~lines 705/716) include `private.has_role('finance_reviewer')` as an OR condition, so a reviewer reads every buyer id and every seller's order lines. Confirmed by probe: a user holding both `finance_reviewer` and a seller account sees competitor sales data and buyer identities. Self-review of one's own withdrawal is correctly blocked (tested); cross-seller order visibility is not restricted at all.

## Open decision this design depends on (not assumed)
What must a reviewer actually see to do their job? I have not been told, and I am not guessing. Below are two candidate designs; which one (or a variant) is correct is for you to decide before implementation.

### Option A — narrow view, no buyer identity (recommended default absent other guidance)
- Remove `finance_reviewer` from `orders_read`/`order_items_read` entirely.
- Add `public.reviewer_payment_exceptions` (a `security_invoker` view, same pattern as `seller_balances`): joins `payment_exceptions` to `orders` for amount/currency/status/order reference only — no `buyer_id`, no shipping/profile data, no other sellers' line-item contents beyond what the exception itself concerns.
- `resolve_payment_exception()` and `review_withdrawal()` already read through SECURITY DEFINER function bodies, not raw table RLS — re-confirm (not re-derive) that neither needs a reviewer to separately SELECT `orders`/`order_items` to operate; from reading 011, `review_withdrawal` only touches `withdrawal_requests`/`sellers`/`ledger_entries`, and `resolve_payment_exception` only touches `payment_exceptions` — so Option A should not break either function, pending a direct test (below) rather than an assumption.

### Option B — scoped order visibility (if your process needs more than exceptions)
- Reviewer sees `orders`/`order_items` only for orders that have an **open** `payment_exceptions` row referencing them (a narrower RLS condition: `exists (select 1 from payment_exceptions pe where pe.order_id = orders.id and pe.status = 'open')`), rather than all orders unconditionally.
- Still excludes buyer-identifying columns from what's exposed, via a view rather than direct table access, if even partial buyer context (e.g., which currency, not who) is needed for dispute handling.

## Dual-role question (not assumed)
May one person hold both a seller account and `finance_reviewer`? Tested today: self-review of one's own withdrawal is blocked; cross-review of other sellers' withdrawals is allowed; under either Option A or B above, a reviewer-seller would see strictly less (no raw buyer/order data under Option A, or only exception-linked orders under Option B) than today, but the dual-role itself is not disallowed by either design unless you also want a hard ban (a trigger on `admin_roles`/`sellers` insert rejecting the combination) — not built here, pending your answer.

## Tables/functions affected
`orders_read`, `order_items_read` RLS policies (to be dropped and recreated, not patched in place, since RLS policies cannot be partially edited); a new view (Option A) or a modified policy condition (Option B); no change needed to `review_withdrawal`, `resolve_payment_exception`, or `audit_logs` access (already super_admin-only, untouched).

## Security and business impact
Removes buyer-identity and competitor-sales exposure to a role whose job is financial review, not order browsing. Cost: any reviewer workflow that today relies on ad hoc `SELECT * FROM orders` browsing would need to move to the new view/scoped policy, or be identified as a workflow you still want (and then designed for explicitly, not defaulted away).

## Test specification
1. **Baseline regression:** re-run the existing reviewer-related checks in `tests/01_functional.sql` (the "reviewer who is also a seller" block) — with the new policy, the check that currently confirms `rs_orders` and `rs_items` are non-zero must flip to zero (Option A) or to "only exception-linked rows" (Option B); this existing test will need its expected values updated once a design is chosen — flagged here, not changed yet.
2. As `finance_reviewer`: `SELECT * FROM orders` returns 0 rows (Option A) or only orders with an open exception (Option B).
3. As `finance_reviewer`: the new view/scoped path returns the exception amount/currency/status but no `buyer_id`/profile columns (Option A), confirmed by column-list inspection of the view, not just a manual spot-check.
4. `review_withdrawal()` and `resolve_payment_exception()` continue to work unchanged for a `finance_reviewer` caller (regression against the full existing functional suite, not a new assumption).
5. `audit_logs` remains unreadable to `finance_reviewer` (already tested; re-confirm unaffected).
6. If a dual-role ban is added (pending your decision): inserting a `finance_reviewer` role for an existing seller's user id is rejected, and vice versa; if not added, explicitly test that the dual-role case still cannot see more than a single-role reviewer would (no privilege escalation via holding both).

## Risks and limitations
Depends entirely on the unanswered "what does a reviewer need to see" question — building Option A on a guess risks blocking a legitimate workflow you haven't described to me. Untestable here: whether your actual review process (outside the database) needs more context than either option provides.
