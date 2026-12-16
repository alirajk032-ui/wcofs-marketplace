-- PATCH F-01  (found by tests/02_concurrency.sh, scenario C3). NOT a numbered migration.
-- Apply AFTER 011_business_functions.sql. Original files are left untouched.
--
-- BUG: private.available_balance() ignored every ledger row whose available_at > now().
-- now() is the START time of the caller's transaction. A withdrawal_hold written by
-- transaction A (started a few ms later) has available_at = A's start time, which is
-- later than the start time of transaction B that began earlier but waited on the
-- seller row lock. B therefore did NOT see A's hold, and both withdrawals passed the
-- balance check -> available balance went negative (overdraw). The ledger_hold_guard
-- backstop uses the same function, so it missed it too.
--
-- FIX: withdrawal holds and releases are reservations of money the seller already has;
-- they must count immediately, whatever their timestamp. Credits and fees from a sale
-- still follow available_at (the seller hold period), unchanged.
begin;

create or replace function private.available_balance(p_seller uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    sum(l.amount_usdt) filter (
      where l.available_at <= now()
         or l.entry_type in ('withdrawal_hold', 'withdrawal_release')),
    0)
  from public.ledger_entries l
  where l.seller_id = p_seller;
$$;

create or replace view public.seller_balances
  with (security_invoker = true) as
select
  s.id as seller_id,
  coalesce(sum(l.amount_usdt), 0) as total_usdt,
  coalesce(sum(l.amount_usdt) filter (
    where l.available_at <= now()
       or l.entry_type in ('withdrawal_hold', 'withdrawal_release')), 0) as available_usdt,
  coalesce(sum(l.amount_usdt) filter (
    where l.available_at >  now()
      and l.entry_type not in ('withdrawal_hold', 'withdrawal_release')), 0) as pending_usdt
from public.sellers s
left join public.ledger_entries l on l.seller_id = s.id
group by s.id;

commit;
