-- 006_alert_scope.sql — store incident scope diagnosis and end timestamp on anomaly alerts (re-runnable).

ALTER TABLE alerts ADD COLUMN IF NOT EXISTS incident_scope text;
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS incident_end timestamptz;
