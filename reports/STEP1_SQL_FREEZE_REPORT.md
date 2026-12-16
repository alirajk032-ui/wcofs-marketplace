# WCOFS — Step 1: Original SQL freeze verification

Date checked: 2026-12-15. Local scratch environment only. No SQL executed, no migration run, no file changed, Supabase not touched.

## Files and checksums

| File | Version (from file header) | Lines | SHA-256 |
|---|---|---|---|
| `wcofs_combined_001_009.sql` | v4 ("corrected v4") | 1364 | `a483ec662ab90128e7ff304a2e65b8a002623438026713aad37578d6ee2f59b6` |
| `010_audit_logs.sql` | v3 ("corrected v3") | 680 | `637de4a20dff46ed0dd5814fff8fee0c0e1402ec88ae9e7f1edf975543fbabcb` |
| `011_business_functions.sql` | v2 ("corrected v2") | 1751 | `532aba5a9f9e3084e67d7387db2811b80a44c4aaaac8ad8aa40e0a786eac19fe` |

## Verification performed
- Recomputed SHA-256 of all three files today and compared against the checksums recorded in `results/SUMMARY.txt` from the validation run on 2026-12-11. **All three match exactly.** The original SQL is unmodified since that run.
- Confirmed no new files appeared alongside them and no in-place edits occurred (file sizes/line counts match prior record: 1364 / 680 / 1751 lines).

## F-01 patch status
- `patches/PATCH_F01_available_balance_holds.sql` present, unmerged, SHA-256 `228e406f23874669a717385c8f771cf50c914003fdc411b967ecf0c1d7429ca0`.
- It is a **separate file only**. None of its content has been copied into `wcofs_combined_001_009.sql`, `010_audit_logs.sql`, or `011_business_functions.sql` — confirmed by the unchanged checksums above.
- Not applied to any database in this step. No migration 012/013 created.

## Conclusion
Original SQL is frozen and verified unchanged. Safe to proceed to Step 2 (design-only review) without risk of working from a stale or silently edited file.
