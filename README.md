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
    └── 04_web_app/               ← Next.js web application (dashboard, calendar, alerts, roles)
```

## Architecture

| Layer | Technology | Folder |
|---|---|---|
| Frontend and API gateway | Next.js (App Router), Tailwind CSS, shadcn/ui, Recharts | `deliverables/04_web_app/` |
| Database and auth | Supabase | (hosted) |
| Forecasting engine | Python, FastAPI, LightGBM / XGBoost | `deliverables/03_backend/` |
| Data analysis and model research | Jupyter notebooks, LightGBM, conformal prediction | `deliverables/01_data_quality/`, `deliverables/02_forecasting_model/` |
| AI extraction and copilot | AI Grid / Gemini | `deliverables/04_web_app/` |

## How to run locally

**Web app**

```bash
cd deliverables/04_web_app
cp .env.example .env.local      # then fill in the keys (never commit .env.local)
npm install
npm run dev
```

**Backend.** See [`deliverables/03_backend/README.md`](deliverables/03_backend/README.md) for the full guide.

```bash
cd deliverables/03_backend
python -m venv .venv          # then activate it
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000     # API docs at http://localhost:8000/docs
```

**Notebooks.** See [`deliverables/README.md`](deliverables/README.md) for the run order.

## Team members

- BERREDJEM Salah Eddine
- TATA Mohamed Saber
- GUENCHI Samir
- CHABLA Inas
