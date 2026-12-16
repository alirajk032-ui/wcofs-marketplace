-- =============================================================================
-- 013_f04_audit_hardening.sql
--
-- STATUS: DRAFTED, NOT EXECUTED (same status as 012_f02_service_role_hardening.sql
-- — see that file's header for why, and README_APP.md for the current rule
-- interpretation). This implements the F-04 audit-hardening design already
-- reviewed in security/design/STEP2_F04_AUDIT_HARDENING_DESIGN.md (as
-- revised, including its Section 4.6 rewrite) together with decisions D-8
-- and D-6, and the open questions resolved in
-- security/tests/STEP2_F04_LEDGER_AUDIT_TEST_SPEC_v2_ADDENDUM.md:
--   - BEFORE INSERT is the chosen trigger timing for ledger_entries.
--   - Only four functions write ledger_entries rows in the frozen SQL:
--     apply_payment, apply_refund, request_withdrawal, review_withdrawal
--     (confirmed by reading database/original/011_business_functions.sql).
--     This migration's approve_ledger_adjustment (012) is a fifth,
--     added after that confirmation.
--   - memo is omitted entirely from the audit payload (the safe default,
--     since private.audit_redact() is JSONB-key-based and memo is plain
--     text it cannot pattern-match into).
--
-- Depends on (apply only after, in order):
--   database/original/wcofs_combined_001_009.sql, 010_audit_logs.sql,
--   database/original/011_business_functions.sql
--   database/migrations/012_f02_service_role_hardening.sql (for
--     approve_ledger_adjustment, which also must tag wcofs.via_function)
--
-- NOT included (per D-6, implementation remains blocked pending privacy/
-- retention policy confirmation — see STEP7_F07_PROFILE_AUDIT_DESIGN.md):
--   - profile create/delete metadata-only audit.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. ledger_entries: exactly one audit row per INSERT, BEFORE INSERT timing,
--    classified (never gated) by the wcofs.via_function marker, memo
--    omitted from the payload.
--
--    Every money-moving function (apply_payment, apply_refund,
--    request_withdrawal, review_withdrawal, approve_ledger_adjustment) is
--    expected to call:
--        perform set_config('wcofs.via_function', '<function name>', true);
--    immediately before its ledger_entries insert. A DIRECT insert (no
--    function call, or a function that forgot to set it) still produces an
--    audit row — it is classified with via_function = null, never skipped.
--    This trigger does not special-case any function name: the tag is
--    recorded verbatim for later analysis and is never used in a
--    conditional that would suppress the insert.
-- ---------------------------------------------------------------------------

create or replace function private.audit_ledger_entry_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
begin
  v_payload := to_jsonb(new) - 'memo';  -- memo deliberately omitted, not redacted

  insert into public.audit_logs
    (actor_id, actor_role, action, entity_type, entity_id, new_data, metadata, source)
  values
    (auth.uid(),
     private.audit_actor_role(),
     'ledger_entries.insert',
     'ledger_entries',
     new.id::text,
     v_payload,
     jsonb_build_object('via_function', current_setting('wcofs.via_function', true)),
     'trigger');

  -- Fail-closed: if the insert above raised, this function never reaches
  -- RETURN and the whole statement (including the original ledger_entries
  -- row) is rolled back by Postgres automatically. No ledger_entries row
  -- can ever be committed without its audit row.
  return new;
end;
$$;

drop trigger if exists zz_audit_ledger_entries_insert on public.ledger_entries;
create trigger zz_audit_ledger_entries_insert
  before insert on public.ledger_entries
  for each row execute function private.audit_ledger_entry_insert();

-- ---------------------------------------------------------------------------
-- 2. currencies: audit every row change (create/update/delete). No column
--    filter — currency rows carry no personal data, so there is no
--    redaction concern beyond the generic private.audit_redact() pass
--    audit_sanitize() already applies to every row.
-- ---------------------------------------------------------------------------

drop trigger if exists zz_audit_currencies on public.currencies;
create trigger zz_audit_currencies
  after insert or update or delete on public.currencies
  for each row execute function private.audit_row_change();

-- ---------------------------------------------------------------------------
-- 3. exchange_rate_snapshots: audit every INSERT, no anomaly filter, per
--    D-8 ("every exchange_rate_snapshots insert audited from the start;
--    refine after scratch load-test results"). This is an INSERT-only
--    table in the original schema (no UPDATE/DELETE expected), so only the
--    insert case is wired.
-- ---------------------------------------------------------------------------

drop trigger if exists zz_audit_exchange_rate_snapshots on public.exchange_rate_snapshots;
create trigger zz_audit_exchange_rate_snapshots
  after insert on public.exchange_rate_snapshots
  for each row execute function private.audit_row_change();

commit;

-- Explicitly out of scope here, and still blocked: profile create/delete
-- audit (D-6) — implementation requires the project owner to confirm a
-- privacy/retention policy first. Do not add it to this file without that
-- confirmation being recorded.
