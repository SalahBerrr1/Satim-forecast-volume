# Explainability & Driver Report — `lightgbm`

## Feature Group Importance Share (%)

| Feature Group | Share (%) |
| --- | ---: |
| Origin-Safe Historical Profile | 93.90% |
| Bank & Channel Structure | 4.32% |
| Calendar & Ramadan/Sport Events | 0.93% |
| Temporal & Algerian Calendar | 0.79% |
| Declared Bank Events | 0.01% |

## Top 15 Predictive Features

| Feature | Group | Share (%) |
| --- | --- | ---: |
| `hist_how_tx_mean` | Origin-Safe Historical Profile | 64.69% |
| `hist_lag_recent_how_tx` | Origin-Safe Historical Profile | 17.51% |
| `log_hist_how_tx_mean` | Origin-Safe Historical Profile | 8.44% |
| `channel` | Bank & Channel Structure | 4.16% |
| `hist_series_app_rate_28d` | Origin-Safe Historical Profile | 1.26% |
| `hist_series_28d_mean` | Origin-Safe Historical Profile | 0.79% |
| `hist_how_amount_mean` | Origin-Safe Historical Profile | 0.50% |
| `hist_how_app_rate` | Origin-Safe Historical Profile | 0.38% |
| `hour` | Temporal & Algerian Calendar | 0.25% |
| `evt_is_aid_day` | Calendar & Ramadan/Sport Events | 0.20% |
| `hist_series_7d_mean` | Origin-Safe Historical Profile | 0.18% |
| `cal_weighted_impact` | Calendar & Ramadan/Sport Events | 0.18% |
| `months_since_launch` | Bank & Channel Structure | 0.12% |
| `hour_sin2` | Temporal & Algerian Calendar | 0.12% |
| `evt_ramadan_nocturnal` | Calendar & Ramadan/Sport Events | 0.09% |

## Top 10 TreeSHAP Drivers (mean |SHAP| in log1p space)

| Feature | Group | Mean |SHAP| | Share (%) |
| --- | --- | ---: | ---: |
| `hist_how_tx_mean` | Origin-Safe Historical Profile | 1.25253 | 47.20% |
| `hist_lag_recent_how_tx` | Origin-Safe Historical Profile | 0.39552 | 14.90% |
| `channel` | Bank & Channel Structure | 0.31015 | 11.69% |
| `log_hist_how_tx_mean` | Origin-Safe Historical Profile | 0.12240 | 4.61% |
| `hist_series_app_rate_28d` | Origin-Safe Historical Profile | 0.05242 | 1.98% |
| `hour` | Temporal & Algerian Calendar | 0.03547 | 1.34% |
| `hist_how_amount_mean` | Origin-Safe Historical Profile | 0.03546 | 1.34% |
| `hist_how_tx_std` | Origin-Safe Historical Profile | 0.02786 | 1.05% |
| `hour_sin` | Temporal & Algerian Calendar | 0.02479 | 0.93% |
| `evt_total_impact` | Calendar & Ramadan/Sport Events | 0.02324 | 0.88% |

## Top Expected Volume Peak Alerts (`pic de volume attendu`)

| Timestamp | Bank | Channel | Predicted Tx | Baseline | Ratio | Drivers |
| --- | --- | --- | ---: | ---: | ---: | --- |
| 2026-11-28 14:00:00+01:00 | BNK_03 | GAB | 11,225 | 9,902 | 1.13x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-27 18:00:00+01:00 | BNK_03 | MOBILE | 10,638 | 7,999 | 1.33x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-25 20:00:00+01:00 | BNK_03 | MOBILE | 10,278 | 6,972 | 1.47x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Dec] Ouverture télépaiement mobile Timbres Fiscaux & Passeports |
| 2026-11-29 19:00:00+01:00 | BNK_03 | MOBILE | 10,152 | 7,624 | 1.33x | [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-25 18:00:00+01:00 | BNK_03 | MOBILE | 10,138 | 7,369 | 1.38x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Dec] Ouverture télépaiement mobile Timbres Fiscaux & Passeports |
| 2026-11-26 19:00:00+01:00 | BNK_03 | MOBILE | 10,059 | 7,734 | 1.30x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-24 20:00:00+01:00 | BNK_03 | MOBILE | 9,922 | 7,375 | 1.34x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Dec] Ouverture télépaiement mobile Timbres Fiscaux & Passeports |
| 2026-11-22 10:00:00+01:00 | BNK_01 | GAB | 9,861 | 9,431 | 1.05x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) |
| 2026-11-26 10:00:00+01:00 | BNK_01 | GAB | 9,810 | 8,628 | 1.14x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-30 19:00:00+01:00 | BNK_03 | MOBILE | 9,685 | 7,143 | 1.36x | [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-22 09:00:00+01:00 | BNK_01 | GAB | 9,663 | 9,252 | 1.04x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) |
| 2026-11-22 11:00:00+01:00 | BNK_01 | GAB | 9,565 | 8,886 | 1.08x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) |
| 2026-11-26 18:00:00+01:00 | BNK_03 | MOBILE | 9,550 | 7,496 | 1.27x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-28 17:00:00+01:00 | BNK_03 | MOBILE | 9,512 | 6,794 | 1.40x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-29 10:00:00+01:00 | BNK_01 | GAB | 9,503 | 9,431 | 1.01x | [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-30 20:00:00+01:00 | BNK_03 | MOBILE | 9,429 | 6,837 | 1.38x | [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-30 18:00:00+01:00 | BNK_03 | MOBILE | 9,428 | 6,899 | 1.37x | [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-24 21:00:00+01:00 | BNK_03 | MOBILE | 9,401 | 6,802 | 1.38x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Dec] Ouverture télépaiement mobile Timbres Fiscaux & Passeports |
| 2026-11-29 09:00:00+01:00 | BNK_01 | GAB | 9,324 | 9,252 | 1.01x | [Cal] Black Friday / Cyber Weekend 2026 |
| 2026-11-25 21:00:00+01:00 | BNK_03 | MOBILE | 9,292 | 6,299 | 1.48x | [Cal] Paie Fonction Publique & Secteur Public (2026-11) ; [Dec] Ouverture télépaiement mobile Timbres Fiscaux & Passeports |
