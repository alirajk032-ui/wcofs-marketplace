# Upload manifest — 2026-12-16

This commit adds only existing, already-produced WCOFS files: the frozen original
SQL, the separate unmerged F-01 patch, and the completed security design/test/report
documents. No SQL was executed. No Supabase project was accessed or modified. F-01
was not merged. Nothing was deployed. No frontend or demo code was added.

## SHA-256 checksums (verified identical before and after this upload)

| File | SHA-256 |
|---|---|
| database/original/wcofs_combined_001_009.sql | a483ec662ab90128e7ff304a2e65b8a002623438026713aad37578d6ee2f59b6 |
| database/original/010_audit_logs.sql | 637de4a20dff46ed0dd5814fff8fee0c0e1402ec88ae9e7f1edf975543fbabcb |
| database/original/011_business_functions.sql | 532aba5a9f9e3084e67d7387db2811b80a44c4aaaac8ad8aa40e0a786eac19fe |
| database/patches/PATCH_F01_available_balance_holds_UNMERGED.sql | 228e406f23874669a717385c8f771cf50c914003fdc411b967ecf0c1d7429ca0 |

## Folder structure
- `database/original/` — the three frozen SQL files, unmodified, plus a README noting they are immutable.
- `database/patches/` — PATCH_F01 only, filename suffixed `_UNMERGED` and documented as not applied.
- `security/design/` — F-02 through F-07 design documents (including F-02 v1 and v2, both kept) and the remediation plan.
- `security/tests/` — the F-04 ledger audit test specification (plus its addendum, filed under design since it's a design clarification), the EIP-55 requirements doc, and the reference EIP-55 checker script.
- `reports/` — the validation report, the SQL freeze report, the PATCH_F01 independent review report, both consolidated review packages, and the validation suite's README.

No file in this commit contains a credential, API key, service_role key, or private key — checked by pattern search before committing.
