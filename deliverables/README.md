# Deliverables · SATIM Transaction Forecast

**DevFest Algiers 2026 · Challenge 04 · FinTech track**

This folder is the complete submission: the data analysis, the forecasting models, the backend and the web application.

```
deliverables/
├── 01_data_quality/        Quality control and exploratory analysis, done before training (2 notebooks)
├── 02_forecasting_model/   Forecasting models, one-time test evaluation, peak detection, explainability, saved production models (4 notebooks)
├── 03_backend/             Python backend: live_api/ (forecast, what-if, alerts from the saved models) + the team's FastAPI engine
├── 04_web_app/             Next.js web application: dashboard, event calendar, declarations, approvals, alerts, explainability, stress map, morning brief, roles
├── 05_srs/                 Software Requirements Specification with UML diagrams (PDF)
├── 06_pitch/               Pitch slides, 5 minutes (PowerPoint)
├── database/               Local PostgreSQL: migrations (schema, Row Level Security, audit trigger), seed, isolation tests
└── docker-compose.yml      One command starts the database, its setup and the forecasting API
```

Each folder has its own README with details.

---


## 0. Run the demo locally (official way)

Everything runs on this machine: no hosted database, no cloud deployment. Prerequisites: Docker, Node.js 20+.

```bash
cd deliverables
cp .env.example .env                 # fill in: two database passwords, the three demo passwords below, a SERVICE_TOKEN
# the saved models must be in 02_forecasting_model/models_final/ (174 MB, not in git yet: ask the team)
docker compose up -d --build         # PostgreSQL 16 + migrations + seed (first start only) + forecasting API on 127.0.0.1:8010

cd 04_web_app
cp .env.example .env.local           # DATABASE_URL=postgres://satim_app:<APP_DB_PASSWORD>@localhost:5433/satim,
                                     # SESSION_SECRET=<32+ random characters>, FORECAST_API_URL=http://localhost:8010,
                                     # SERVICE_TOKEN=<same as in deliverables/.env>
npm install
npm run dev                          # http://localhost:3000
```

- **Reset the demo data:** `cd deliverables/database && npm install && npm run seed`.
- **Refresh the alerts after a data change:** approving or rejecting an event does it automatically, or call `POST http://127.0.0.1:8010/alerts/refresh` with the header `X-Service-Token`.

**Demo logins** (synthetic accounts created by the seed; the passwords are the values put in `deliverables/.env`):

| Role | Bank | Email | Password (demo) |
|---|---|---|---|
| Central admin | network | `supervision.centrale@switch-dz.org` | `Central2026!` |
| Bank admin | BNK_01 | `monetique.admin@bnk01.dz` | `BankAdmin2026!` |
| Bank user | BNK_01 | `switch.ops@bnk01.dz` | `BankUser2026!` |
| Bank admin | BNK_02 | `paiements.admin@bnk02.dz` | `BankAdmin2026!` |
| Bank user | BNK_02 | `ebanking.ops@bnk02.dz` | `BankUser2026!` |

The other banks follow the same pattern (`monetique.admin@bnk03.dz`, `cartes.admin@bnk04.dz`, `monetique.admin@bnk05.dz`, …). The full list is in `03_backend/data/raw/users.csv`.

**Demo journey:**
1. Sign in as the BNK_01 bank user and declare a "bank only" event.
2. Sign in as the BNK_01 bank admin and approve it on the *Approvals* page, where the audit trail is shown.
3. The forecast for that bank changes and the alerts are regenerated.
4. Sign in as BNK_02 to see that the event is invisible to them.

**Checks:**
- `npm run test:isolation` (SQL, 18 checks) and `node test-http-isolation.mjs` (HTTP, 19 checks) in `database/`;
- `python -m pytest -q tests` (20 checks) in `03_backend/live_api/`, with `DATABASE_URL` set to the local database.

---

## 1. Where each evaluation criterion is addressed

| # | Criterion (weight) | Where to look |
|---|---|---|
| 1 | **Forecast quality** (20%): error on test data vs a simple baseline | `02_forecasting_model`: test WAPE **8.36% / 9.85% / 9.91%** at +1 h / +24 h / +168 h, against **17.76%** for the seasonal-naive baseline. The test set was scored once. |
| 2 | **Event handling** (15%): calendar, adding events, effect on forecasts | `01_data_quality` Part 2 measures every event's effect (from ×0.35 to ×1.96). `02_forecasting_model` Part 1 shows an approved declaration raising the forecast by **+32.7%** while a pending one changes nothing. The app implements the calendar and declarations. |
| 3 | **Dashboard usefulness** (15%) | `04_web_app` (dashboard, filters, calendar, approvals, alerts), fed live by the forecasting API: P10/P50/P90 for the next 168 h, an "expected volume peak" flag from the peak classifier, alerts with priority, reason and suggested verification, and a capacity watch against `capacity_tx_per_hour`. |
| 4 | **Innovation and explainability** (15%) | Counterfactual baseline (`01` Part 2), per-feature TreeSHAP explanations (`02_forecasting_model/part4_explainability.ipynb`), live peak explanations (`/explain` & `"Why this peak?"`), global explainability dashboard (`"How the model thinks"` at `/explainability`), and conformal P10–P90 intervals (`02`). |
| 5 | **Feasibility, demo, pitch** (15%) | One local stack: `docker compose up` starts PostgreSQL and the live forecasting API, which serves the saved production models (`02/models_final/` + manifest). The web app runs with `npm run dev`. Notebooks rerun end to end. |
| 6 | **Security and access** (10%) | Three roles with server-side sessions. **PostgreSQL Row Level Security** on every bank-scoped table, using a restricted database role (no superuser, no BYPASSRLS, owns no table). Approvals: the bank admin validates bank-only events, the central admin the others. The **audit trail is written by a database trigger**. Proven by 18 SQL and 19 HTTP isolation checks (`database/`). Data-side evidence: a bank's declared events move only that bank (`01` Part 2 §5). |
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
| Demo | see §0: `docker compose up -d --build`, then `npm run dev` in `04_web_app` | ~3 min the first time |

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
| **Gemini (Google)**, used as a coding agent | Helped build the peak explanations, capacity countdown, event replay, trust score, stress map, morning brief, outage tools and what-if chat. |
| *(team to complete)* | Other AI tools used for the web app, backend or AI assistant (e.g. Gemini / Google AI Studio, AI Grid, Groq). |
