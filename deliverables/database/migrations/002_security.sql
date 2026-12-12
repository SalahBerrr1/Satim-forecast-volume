-- 002_security.sql — Row Level Security and privileges (re-runnable).
-- The web app and backend connect as "satim_app": LOGIN, NOSUPERUSER, NOBYPASSRLS, not the owner of any table,
-- so every policy below applies to it. The role itself (and its password) is created by migrate.mjs from APP_DB_PASSWORD.
-- Each request runs in a transaction that first sets the session context:
--   SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true), set_config('app.bank_id', $3, true);
-- (set_config(..., true) = SET LOCAL: the values vanish at COMMIT/ROLLBACK and never leak to the next request.)

CREATE OR REPLACE FUNCTION app_user() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '') $$;
CREATE OR REPLACE FUNCTION app_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.role', true), '') $$;
CREATE OR REPLACE FUNCTION app_bank() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.bank_id', true), '') $$;
CREATE OR REPLACE FUNCTION is_central() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(app_role() = 'central_admin', false) $$;

-- Login lookup: the only way to read a password hash. SECURITY DEFINER runs as the owner, so satim_app needs no access to the column.
CREATE OR REPLACE FUNCTION auth_lookup(p_email text)
RETURNS TABLE (user_id text, password_hash text, role text, bank_id text, full_name text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT u.user_id, u.password_hash, u.role, u.bank_id, u.full_name, u.email FROM users u WHERE lower(u.email) = lower(p_email)
$$;
-- Session profile by id (used after the signed session cookie is verified).
CREATE OR REPLACE FUNCTION auth_profile(p_user_id text)
RETURNS TABLE (user_id text, role text, bank_id text, full_name text, email text, bank_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT u.user_id, u.role, u.bank_id, u.full_name, u.email, b.bank_name FROM users u LEFT JOIN banks b USING (bank_id) WHERE u.user_id = p_user_id
$$;
REVOKE ALL ON FUNCTION auth_lookup(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_profile(text) FROM PUBLIC;

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'satim_app') THEN
        EXECUTE 'GRANT USAGE ON SCHEMA public TO satim_app';
        EXECUTE 'GRANT EXECUTE ON FUNCTION auth_lookup(text), auth_profile(text), app_user(), app_role(), app_bank(), is_central() TO satim_app';
        EXECUTE 'GRANT SELECT ON banks, calendar_events, declared_events, event_audit_log, alerts, settings TO satim_app';
        EXECUTE 'GRANT SELECT (user_id, role, bank_id, full_name, email, created_at) ON users TO satim_app';   -- never password_hash
        EXECUTE 'GRANT INSERT, UPDATE ON declared_events, calendar_events TO satim_app';
        EXECUTE 'GRANT INSERT, UPDATE ON alerts TO satim_app';
        EXECUTE 'GRANT INSERT, UPDATE ON settings TO satim_app';
        EXECUTE 'GRANT USAGE ON SEQUENCE declared_event_seq, alerts_alert_id_seq, settings_setting_id_seq TO satim_app';
        -- no privilege at all on event_audit_log writes: only the SECURITY DEFINER trigger (003) can insert
    END IF;
END $$;

ALTER TABLE banks           ENABLE ROW LEVEL SECURITY;
ALTER TABLE users           ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE declared_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts          ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings        ENABLE ROW LEVEL SECURITY;

-- banks: central admin sees every bank; bank staff see only their own bank.
DROP POLICY IF EXISTS banks_read ON banks;
CREATE POLICY banks_read ON banks FOR SELECT USING (is_central() OR bank_id = app_bank());

-- users: yourself; a bank admin sees the users of their bank; central admin sees everyone.
DROP POLICY IF EXISTS users_read ON users;
CREATE POLICY users_read ON users FOR SELECT
    USING (is_central() OR user_id = app_user() OR (app_role() = 'bank_admin' AND bank_id = app_bank()));

-- calendar events: the shared national calendar — readable by any signed-in user, written only by the central admin.
DROP POLICY IF EXISTS cal_read ON calendar_events;
DROP POLICY IF EXISTS cal_insert ON calendar_events;
DROP POLICY IF EXISTS cal_update ON calendar_events;
CREATE POLICY cal_read   ON calendar_events FOR SELECT USING (app_user() IS NOT NULL);
CREATE POLICY cal_insert ON calendar_events FOR INSERT WITH CHECK (is_central());
CREATE POLICY cal_update ON calendar_events FOR UPDATE USING (is_central()) WITH CHECK (is_central());

-- declared events: own bank (all statuses and visibilities) + other banks' events only once approved AND not organisation-only.
DROP POLICY IF EXISTS dec_read ON declared_events;
DROP POLICY IF EXISTS dec_insert ON declared_events;
DROP POLICY IF EXISTS dec_validate ON declared_events;
CREATE POLICY dec_read ON declared_events FOR SELECT USING (
    app_user() IS NOT NULL AND (
        is_central()
        OR bank_id = app_bank()
        OR (visibility <> 'organisation_uniquement' AND validation_status = 'approuvé')
    )
);
-- a declaration is created pending, by its author, for the author's own bank
CREATE POLICY dec_insert ON declared_events FOR INSERT WITH CHECK (
    app_user() IS NOT NULL AND created_by = app_user() AND validation_status = 'en_attente'
    AND validated_by IS NULL AND (bank_id = app_bank() OR is_central())
);
-- validation rights: the bank admin validates organisation-only events of their own bank; the central admin validates the rest
CREATE POLICY dec_validate ON declared_events FOR UPDATE
    USING (
        (app_role() = 'bank_admin' AND bank_id = app_bank() AND visibility = 'organisation_uniquement')
        OR (is_central() AND visibility <> 'organisation_uniquement')
    )
    WITH CHECK (
        (app_role() = 'bank_admin' AND bank_id = app_bank() AND visibility = 'organisation_uniquement')
        OR (is_central() AND visibility <> 'organisation_uniquement')
    );

-- audit log: readable for the entities the reader can see (RLS of declared_events applies inside the sub-query).
DROP POLICY IF EXISTS audit_read ON event_audit_log;
CREATE POLICY audit_read ON event_audit_log FOR SELECT USING (
    is_central()
    OR (entity_type = 'calendar_event' AND app_user() IS NOT NULL)
    OR (entity_type = 'declared_event' AND EXISTS (SELECT 1 FROM declared_events d WHERE d.declared_event_id = entity_id))
);

-- alerts: per bank. Bank staff read and acknowledge their own bank's alerts; central admin sees all and can create them.
DROP POLICY IF EXISTS alerts_read ON alerts;
DROP POLICY IF EXISTS alerts_ack ON alerts;
DROP POLICY IF EXISTS alerts_insert ON alerts;
CREATE POLICY alerts_read   ON alerts FOR SELECT USING (is_central() OR bank_id = app_bank());
CREATE POLICY alerts_ack    ON alerts FOR UPDATE USING (is_central() OR bank_id = app_bank()) WITH CHECK (is_central() OR bank_id = app_bank());
CREATE POLICY alerts_insert ON alerts FOR INSERT WITH CHECK (is_central() OR app_role() = 'service');

-- settings: network-wide settings readable by all, own bank settings for bank staff; bank admin edits own bank, central edits all.
DROP POLICY IF EXISTS settings_read ON settings;
DROP POLICY IF EXISTS settings_write ON settings;
DROP POLICY IF EXISTS settings_update ON settings;
CREATE POLICY settings_read   ON settings FOR SELECT USING (app_user() IS NOT NULL AND (bank_id IS NULL OR is_central() OR bank_id = app_bank()));
CREATE POLICY settings_write  ON settings FOR INSERT WITH CHECK (is_central() OR (app_role() = 'bank_admin' AND bank_id = app_bank()));
CREATE POLICY settings_update ON settings FOR UPDATE USING (is_central() OR (app_role() = 'bank_admin' AND bank_id = app_bank()))
    WITH CHECK (is_central() OR (app_role() = 'bank_admin' AND bank_id = app_bank()));
