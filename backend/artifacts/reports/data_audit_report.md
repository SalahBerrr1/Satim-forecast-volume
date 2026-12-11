# Data Audit Report — Transaction Forecast DevFest Alger 2026

- **Dataset Directory**: `/content/ML/data/raw`
- **Banks**: 5 (BNK_01, BNK_02, BNK_03, BNK_04, BNK_05)
- **Users**: 16 | Roles: `{'administrateur_central': 1, 'administrateur_banque': 5, 'utilisateur_banque': 10}`
- **Transactions Rows**: 772,826 raw -> 772,440 unique `(timestamp_hour, bank_id, channel, tx_type)`
- **Exact Duplicates**: 386 | **Conflicting Duplicates**: 0
- **Time Span**: `2025-01-01T00:00:00+01:00` -> `2026-10-31T23:00:00+01:00`
- **Active Series Count**: 50 `(bank_id, channel, tx_type)` combinations
- **Missing Value Rows**: `{'tx_count': 2501, 'approved_count': 2501, 'declined_count': 2501, 'amount_dzd': 2501}`
- **Accounting Integrity**: `approved + declined != tx_count`: 0, negatives: 0, amount mismatch: 0
- **Continuity Gaps Inside Active Windows**: 0

## Channel Summary

| Channel | Valid Rows | Mean Tx/Hour | Approval Rate | Mean Ticket (DZD) |
| --- | ---: | ---: | ---: | ---: |
| ECOMMERCE | 222,688 | 248.73 | 0.8979 | 3,862.90 |
| GAB | 80,115 | 2525.38 | 0.9625 | 15,730.49 |
| GUICHET | 80,110 | 50.67 | 0.9855 | 38,450.46 |
| MOBILE | 307,329 | 305.70 | 0.9510 | 7,316.09 |
| TPE | 80,083 | 192.42 | 0.9720 | 8,034.79 |

## Events & Peak Labels Summary
- **Calendar Events**: 110 (Nov 2026: 6)
- **Declared Events**: 50 (Nov 2026: 6) | Status: `{'approuvé': 45, 'rejeté': 4, 'en_attente': 1}` | Visibility: `{'publié_immédiatement': 16, 'soumis_validation': 26, 'organisation_uniquement': 8}`
- **Audit Log Entries**: 253 | Actions: `{'CREATE': 160, 'UPDATE': 44, 'APPROVE': 45, 'REJECT': 4}`
- **Peak Labels (Train)**: 152 | Types: `{'pic_événement': 112, 'incident_baisse': 12, 'baisse_événement': 11, 'pic_inexpliqué': 4, 'maintenance': 13}`
