-- 003_audit.sql — audit trail written by the database itself (re-runnable).
-- Every INSERT / UPDATE on calendar_events and declared_events writes event_audit_log rows:
--   INSERT                      -> CREATE
--   validation_status -> approuvé / confirmé -> APPROVE,  -> rejeté -> REJECT
--   any other tracked field     -> UPDATE (one row per changed field, with old and new value)
-- Actor and comment come from the request context (app.user_id, app.comment). The function is SECURITY DEFINER,
-- so the application role cannot write the audit table directly and cannot skip the trigger.

CREATE OR REPLACE FUNCTION audit_event_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    etype  text := CASE TG_TABLE_NAME WHEN 'declared_events' THEN 'declared_event' ELSE 'calendar_event' END;
    eid    text;
    actor  text := coalesce(nullif(current_setting('app.user_id', true), ''), 'system');
    cmt    text := nullif(current_setting('app.comment', true), '');
    o      jsonb;
    n      jsonb := to_jsonb(NEW);
    f      text;
    act    text;
BEGIN
    eid := CASE WHEN etype = 'declared_event' THEN n ->> 'declared_event_id' ELSE n ->> 'event_id' END;
    IF TG_OP = 'INSERT' THEN
        INSERT INTO event_audit_log (entity_type, entity_id, action, actor_user_id, field_changed, old_value, new_value, comment)
        VALUES (etype, eid, 'CREATE', actor, 'validation_status', NULL, n ->> 'validation_status', cmt);
        RETURN NEW;
    END IF;
    o := to_jsonb(OLD);
    FOREACH f IN ARRAY ARRAY['validation_status', 'declared_impact', 'expected_impact', 'start_datetime', 'end_datetime',
                             'title', 'channels_concerned', 'visibility', 'description'] LOOP
        IF n ? f AND (o ->> f) IS DISTINCT FROM (n ->> f) THEN
            act := CASE
                       WHEN f = 'validation_status' AND n ->> f IN ('approuvé', 'confirmé') THEN 'APPROVE'
                       WHEN f = 'validation_status' AND n ->> f = 'rejeté' THEN 'REJECT'
                       ELSE 'UPDATE'
                   END;
            INSERT INTO event_audit_log (entity_type, entity_id, action, actor_user_id, field_changed, old_value, new_value, comment)
            VALUES (etype, eid, act, actor, f, o ->> f, n ->> f, cmt);
        END IF;
    END LOOP;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION audit_event_change() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_audit_declared ON declared_events;
CREATE TRIGGER trg_audit_declared AFTER INSERT OR UPDATE ON declared_events
    FOR EACH ROW EXECUTE FUNCTION audit_event_change();
DROP TRIGGER IF EXISTS trg_audit_calendar ON calendar_events;
CREATE TRIGGER trg_audit_calendar AFTER INSERT OR UPDATE ON calendar_events
    FOR EACH ROW EXECUTE FUNCTION audit_event_change();
