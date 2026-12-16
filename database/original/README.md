# Original WCOFS SQL — frozen, immutable

- `wcofs_combined_001_009.sql` — v4 ("corrected v4")
- `010_audit_logs.sql` — v3 ("corrected v3")
- `011_business_functions.sql` — v2 ("corrected v2")

These three files are the frozen baseline. Do not edit them in place — any change
goes into `database/patches/` or a new migration file, never into these.
SHA-256 checksums are recorded in `reports/STEP1_SQL_FREEZE_REPORT.md` and
`reports/REPORT.md`.
