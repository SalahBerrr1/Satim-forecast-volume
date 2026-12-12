# Live forecasting service. Build context: deliverables/ (see docker-compose.yml).
# Models, forecast_lib and the dataset are mounted read-only at run time (not baked into the image).
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    FORECAST_LIB_DIR=/srv/forecasting/src MODELS_DIR=/srv/forecasting/models_final DATA_DIR=/srv/data/raw
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 curl && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/live_api
COPY 03_backend/live_api/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY 03_backend/live_api/ .
RUN useradd --create-home --uid 10001 app && chown -R app /srv/live_api
USER app
EXPOSE 8010
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=10 CMD curl -fs http://localhost:8010/health || exit 1
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8010"]
