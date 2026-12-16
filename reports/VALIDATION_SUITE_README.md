# WCOFS validation suite

Everything here runs on a **throwaway local PostgreSQL**. Nothing connects to Supabase. Nothing here is production-ready.

## If you only read on your phone
Open `REPORT.md` (findings and severities). Test output is in `results/`. You do not need to run anything.

## If someone (or a computer) will re-run it
Needs: Linux/macOS, PostgreSQL 14+ binaries (`initdb`, `pg_ctl`, `psql`), Python 3, bash.
```
unzip wcofs_validation.zip && cd wcofs_validation
./run_all.sh          # ~5-8 minutes; prints OVERALL (patched): ALL TESTS PASSED or lists failures
```
`./setup_scratch_cluster.sh` starts a local server on a unix socket only (`/tmp/wcofs_sock`, data in `/var/tmp/wcofs_scratch`). `lib.sh` refuses to run if the host is not local or looks like Supabase.

## Folder
| Path | What |
|---|---|
| `sql/` | **Unmodified copies** of 001-009 v4, 010 v3, 011 v2 (checksums in `results/SUMMARY.txt`) plus `scratch_supabase_stub.sql` (fake roles and `auth` schema, scratch only) |
| `patches/PATCH_F01_available_balance_holds.sql` | The one SQL fix found necessary (finding F-01). Separate file; originals untouched. Not a numbered migration. |
| `tests/01_functional.sql` | 183 behavioural checks (orders, payments, refunds, withdrawals, guards, audit, retention, privileges, address validation, reviewer-who-is-seller, profile audit) |
| `tests/02_concurrency.sh` | Real parallel sessions: duplicate payments, withdrawals, payment-vs-expiry, payment-vs-cancel, last-stock, refund races |
| `tests/03_probes.sql` | Informational probes: what `service_role` can do, which operations are not audited, what `finance_reviewer` can read |
| `tools/eip55_reference.py` | Reference EIP-55 checker + self-test (see `docs/`) |
| `docs/EIP55_server_side_requirements.md` | Requirement for ERC20/BEP20 address checksums |
| `results/` | Output of the last run |

Run one part only: `./run_functional.sh`, `tests/02_concurrency.sh`, `./run_probes.sh`. Run against the ORIGINAL files without the patch: `APPLY_PATCHES=0 ./run_functional.sh`.

## What these tests do NOT prove
Real Supabase behaviour (PostgREST, real `auth` schema and default privileges, pg_cron, function ownership), load, or anything about your real data. See REPORT.md section "Not tested".
