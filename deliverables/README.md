# Deliverables · SATIM Transaction Forecast

**DevFest Algiers 2026 · Challenge 04 · FinTech track**

This folder is the complete submission: the data analysis, the forecasting models, the backend and the web application.

```
deliverables/
├── 01_data_quality/        Quality control and exploratory analysis, done before training (2 notebooks)
├── 02_forecasting_model/   Forecasting models, one-time test evaluation, saved production models (2 notebooks)
├── 03_backend/             Python FastAPI forecasting engine (API, monitoring, model registry, tests)
└── 04_web_app/             Next.js web application: dashboard, event calendar, declarations, alerts, roles
```

Each folder has its own README with details.

---

## 1. Where each evaluation criterion is addressed

| # | Criterion (weight) | Where to look |
|---|---|---|
| 1 | **Forecast quality** (20%): error on test data vs a simple baseline | `02_forecasting_model`: test WAPE **8.36% / 9.85% / 9.91%** at +1 h / +24 h / +168 h, against **17.76%** for the seasonal-naive baseline. The test set was scored once. |
| 2 | **Event handling** (15%): calendar, adding events, effect on forecasts | `01_data_quality` Part 2 measures every event's effect (from ×0.35 to ×1.96). `02_forecasting_model` Part 1 shows an approved declaration raising the forecast by **+32.7%** while a pending one changes nothing. The app implements the calendar and declarations. |
| 3 | **Dashboard usefulness** (15%) | `04_web_app` (dashboard, filters, calendar, alerts). The model outputs it can display are `02_forecasting_model/outputs/part1_model_development/forecast_next_168h.csv` and `alerts_next_168h.csv`. |
| 4 | **Innovation and explainability** (15%) | A counterfactual baseline and joint regression to separate overlapping events (`01` Part 2), per-feature-group contributions and estimated event effects (`02` Part 1), and calibrated P10–P90 intervals using conformal prediction (`02`). |
| 5 | **Feasibility, demo, pitch** (15%) | Saved production models with a manifest (`02/models_final/`), the FastAPI backend (`03_backend`), the web app (`04_web_app`), and notebooks that rerun end to end. |
| 6 | **Security and access** (10%) | The app implements roles, bank separation and validation (`04_web_app`). Data-side evidence: a bank's declared events move **only that bank** (×1.40 vs ×1.00 for the others), and the audit log is complete (`01` Part 1 §9, Part 2 §5–§6). |
| 7 | **Use of AI and Google technologies** (10%) | The AI assistant in `04_web_app`. See also the AI-tools disclosure in §6 below. |

## 2. Testing & validation requirements

| Requirement (brief) | Answer |
|---|---|
| Own test protocol on a held-out split of 2025-01-01 → 2026-10-31 | Train 29 Jan 2025 → 30 Jun 2026 · validation Jul–Aug 2026 · **test Sep 1 – Oct 31 2026**, never used for any choice. |
| Compare against a simple baseline | Seasonal naive (same hour last week) and the 4-week hourly profile. |
| Report forecast error, peak detection, false-alarm rate | WAPE, MAE, peak precision / recall / F1, false-alarm rate (`02` README). |
| Three horizons with an uncertainty estimate | +1 h, +24 h, +168 h, each with a calibrated P10–P90 range (coverage 80–84% against an 80% target). |
| Run your own quality control and exploratory analysis before training | `01_data_quality` (25 logged checks in Part 1 and 18 findings in Part 2, each with a decision). |
| Use the labelled unusual periods; handle event statuses; respect launch dates; *"expected volume peak"* wording | `01` Part 1 §6, §9, §11, §12 and `02` Part 1 §7, §10. |
| No leakage, no overfitting | Automated leakage test and shuffled-target check, both PASS. Train / validation / test gaps are reported (`02` README §6). |

## 3. How to reproduce, in order

| Step | Command (from the repository root) | Time |
|---|---|---|
| 1 | `cd deliverables/01_data_quality && jupyter nbconvert --to notebook --execute --inplace part1_data_quality_checks.ipynb` | ~2 min |
| 2 | `jupyter nbconvert --to notebook --execute --inplace part2_event_impact_and_features.ipynb` (same folder) | ~10 min |
| 3 | `cd ../02_forecasting_model && jupyter nbconvert --to notebook --execute --inplace part1_model_development.ipynb` | ~8 min |
| 4 | `jupyter nbconvert --to notebook --execute --inplace part2_final_pipeline.ipynb` | ~20 min |
| Backend | `cd deliverables/03_backend && pip install -r requirements.txt && uvicorn app.main:app --port 8000` | see `03_backend/README.md` |
| Web app | `cd deliverables/04_web_app && cp .env.example .env.local && npm install && npm run dev` (fill in the keys) | — |

Python packages for the notebooks: `pandas numpy scipy statsmodels scikit-learn lightgbm xgboost catboost optuna matplotlib jupyter`. The data are the 7 synthetic CSV files of `student_pack_devFest` in `03_backend/data/raw/`.

## 4. Rules respected

- **Synthetic data only.** Only the challenge's aggregated synthetic dataset is used: no external data and no individual transaction records.
- **Timezone.** All timestamps are `Africa/Algiers`, fixed UTC+01:00 (ISO 8601).
- **No look-ahead.** Events count only once they are known (as-of); declarations count only once approved and only for their own bank; outages are masked, never filled with zeros.
- **Honest test.** The test set is used once; every choice is made on training or validation data.
- **Wording.** Alerts say *"expected volume peak"*; capacity wording is used only against `capacity_tx_per_hour`.
- **No secrets in the repository.** `.env.local` is git-ignored, and `.env.example` holds empty placeholders.

## 5. Known limits

Each folder lists its own limits: `01_data_quality/README.md` §9 and `02_forecasting_model/README.md` §8. The main ones:

- Large spikes are under-predicted by P50, so use the P90 "possible peak".
- Rare downward events, such as maintenance, are learnt poorly and need a rule or human review.
- Peak metrics rest on 13 labelled windows.
- The data is synthetic.

## 6. AI tools used during development

The brief requires disclosing all AI tools and models used during development.

| Tool / model | Used for |
|---|---|
| **Claude Code (Anthropic), model Claude Opus 5.5** | Helped write the data-analysis and forecasting notebooks (`01_data_quality`, `02_forecasting_model`), and the documentation in these folders. Every number reported comes from an executed notebook, and the team reviewed the results. |
| *(team to complete)* | Other AI tools used for the web app, backend or AI assistant (e.g. Gemini / Google AI Studio, AI Grid, Groq). |
