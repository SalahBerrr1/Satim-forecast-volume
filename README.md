# SATIM Transaction Forecast

**DevFest Algiers 2026 · Challenge 04 (FinTech track)**: an intelligent platform that forecasts electronic-payment volumes and flags expected peaks.

## The problem

Payment management is reactive today: banks find out about volume peaks when they happen. The goal is to **anticipate** them.

## The solution

- **Hybrid ML forecasting** at +1 h, +24 h and +7 days, with an uncertainty range.
- **Event calendar** with event declaration and validation by bank and central administrators.
- **Configurable alerts**, worded as *"expected volume peak"*.
- **AI copilot.**

## Repository map

Everything the jury evaluates lives in [`deliverables/`](deliverables/). Its [README](deliverables/README.md) maps each folder to the evaluation criteria.

```
Satim-forecast-volume/
├── README.md                     ← you are here
└── deliverables/
    ├── README.md                 ← map of the submission (criteria, protocol, setup, AI disclosure)
    ├── 01_data_quality/          ← quality control and exploratory analysis (notebooks)
    ├── 02_forecasting_model/     ← forecasting models, evaluation, saved models (notebooks)
    ├── 03_backend/               ← Python FastAPI forecasting engine
    ├── 04_web_app/               ← Next.js web application (dashboard, calendar, alerts, roles)
    ├── 05_srs/                   ← Software Requirements Specification (PDF)
    ├── 06_pitch/                 ← pitch slides (PowerPoint)
    └── database/                 ← PostgreSQL migrations, seed, isolation tests
```

## Architecture

| Layer | Technology | Folder |
|---|---|---|
| Frontend and API gateway | Next.js (App Router), Tailwind CSS, shadcn/ui, Recharts | `deliverables/04_web_app/` |
| Database and auth | Local PostgreSQL 16 (Docker): Row Level Security, audit trigger; server-side sessions | `deliverables/database/` |
| Forecasting engine | Python, FastAPI, LightGBM (live API serving the saved models) | `deliverables/03_backend/live_api/` |
| Data analysis and model research | Jupyter notebooks, LightGBM, conformal prediction | `deliverables/01_data_quality/`, `deliverables/02_forecasting_model/` |
| AI extraction and copilot | AI Grid / Gemini | `deliverables/04_web_app/` |

## How to run locally

Everything runs on this machine. Full steps, demo logins and checks: **[`deliverables/README.md` §0](deliverables/README.md)**.

```bash
cd deliverables && cp .env.example .env      # fill in the passwords
docker compose up -d --build                  # database + setup + forecasting API
cd 04_web_app && cp .env.example .env.local   # fill in DATABASE_URL, SESSION_SECRET, FORECAST_API_URL, SERVICE_TOKEN
npm install && npm run dev                    # http://localhost:3000
```

**Repository:** https://github.com/SalahBerrr1/Satim-forecast-volume

## Team members

- BERREDJEM Salah Eddine
- TATA Mohamed Saber
- GUENCHI Samir
- CHABLA Inas
