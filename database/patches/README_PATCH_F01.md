# PATCH_F01_available_balance_holds_UNMERGED.sql

**STATUS: UNMERGED. Not applied to any original file. Not production-ready.**

Fixes a confirmed concurrency bug in `private.available_balance()` (the function ignored
ledger holds/releases based on their stored timestamp, allowing concurrent withdrawals to
overdraw a seller's balance).

Independently reviewed and tested on a disposable local PostgreSQL 16.15 database only:
183/183 functional checks passed; 3 full concurrency runs, 21/21 passed each time.
Full evidence: `reports/PATCH_F01_REVIEW_REPORT.md`.

Never run against Supabase or any production database from this session.
Requires the repository owner's explicit approval before being merged into a corrected migration.
