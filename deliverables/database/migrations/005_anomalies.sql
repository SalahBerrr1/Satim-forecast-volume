-- 005_anomalies.sql — allow anomaly flag alert types ('unexpected drop', 'unexpected surge') in alerts (re-runnable).

ALTER TABLE alerts DROP CONSTRAINT IF EXISTS alerts_alert_type_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_alert_type_check
    CHECK (alert_type IN ('expected volume peak', 'capacity watch', 'unexpected drop', 'unexpected surge'));
