-- 004_service.sql — the forecasting service (deliverables/03_backend/live_api) under RLS (re-runnable).
-- The service connects as satim_app (no superuser, no BYPASSRLS) with the context app.role = 'service'.
-- It needs every bank's approved declarations to forecast that bank (each declared event only enters the features of its
-- own bank, so bank isolation of the forecasts is preserved), the banks' capacity, and the right to replace its open alerts.
-- The service is reachable only from the web server on this machine; the browser never talks to it or to the database.

DROP POLICY IF EXISTS dec_read ON declared_events;
CREATE POLICY dec_read ON declared_events FOR SELECT USING (
    app_user() IS NOT NULL AND (
        is_central()
        OR app_role() = 'service'
        OR bank_id = app_bank()
        OR (visibility <> 'organisation_uniquement' AND validation_status = 'approuvé')
    )
);

DROP POLICY IF EXISTS banks_read ON banks;
CREATE POLICY banks_read ON banks FOR SELECT USING (is_central() OR app_role() = 'service' OR bank_id = app_bank());

DROP POLICY IF EXISTS alerts_read ON alerts;
CREATE POLICY alerts_read ON alerts FOR SELECT USING (is_central() OR app_role() = 'service' OR bank_id = app_bank());

DROP POLICY IF EXISTS alerts_delete ON alerts;
CREATE POLICY alerts_delete ON alerts FOR DELETE USING (app_role() = 'service' AND status = 'open');

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'satim_app') THEN
        EXECUTE 'GRANT DELETE ON alerts TO satim_app';
    END IF;
END $$;
