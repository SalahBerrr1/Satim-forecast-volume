-- 001_schema.sql — tables of the SATIM Transaction Forecast platform (re-runnable).
-- Timestamps are timestamptz; the application works in Africa/Algiers (fixed UTC+01:00).

CREATE TABLE IF NOT EXISTS banks (
    bank_id                text PRIMARY KEY,
    bank_name              text NOT NULL,
    bank_type              text,
    card_network           text,
    estimated_active_cards integer,
    gab_count              integer,
    tpe_count              integer,
    branch_count           integer,
    capacity_tx_per_hour   integer,
    primary_regions        text,
    launch_tpe             timestamptz,
    launch_gab             timestamptz,
    launch_ecommerce       timestamptz,
    launch_mobile          timestamptz,
    launch_guichet         timestamptz
);

CREATE TABLE IF NOT EXISTS users (
    user_id       text PRIMARY KEY,
    role          text NOT NULL CHECK (role IN ('central_admin', 'bank_admin', 'bank_user')),
    bank_id       text REFERENCES banks (bank_id),
    full_name     text NOT NULL,
    email         text NOT NULL UNIQUE,
    password_hash text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT users_bank_matches_role CHECK ((role = 'central_admin') = (bank_id IS NULL))
);

CREATE TABLE IF NOT EXISTS calendar_events (
    event_id           text PRIMARY KEY,
    title              text NOT NULL,
    category           text NOT NULL,
    start_datetime     timestamptz NOT NULL,
    end_datetime       timestamptz NOT NULL,
    scope              text NOT NULL DEFAULT 'national',
    channels_concerned text NOT NULL,
    expected_impact    text NOT NULL CHECK (expected_impact IN ('faible', 'moyen', 'élevé')),
    description        text,
    source             text,
    validation_status  text NOT NULL CHECK (validation_status IN ('confirmé', 'estimé', 'proposé')),
    confidence_level   numeric,
    responsible_user   text REFERENCES users (user_id),
    CHECK (end_datetime >= start_datetime)
);

CREATE SEQUENCE IF NOT EXISTS declared_event_seq START 1;
CREATE TABLE IF NOT EXISTS declared_events (
    declared_event_id  text PRIMARY KEY DEFAULT ('DEC_' || lpad(nextval('declared_event_seq')::text, 4, '0')),
    bank_id            text NOT NULL REFERENCES banks (bank_id),
    created_by         text NOT NULL REFERENCES users (user_id),
    title              text NOT NULL,
    event_type         text NOT NULL,
    start_datetime     timestamptz NOT NULL,
    end_datetime       timestamptz NOT NULL,
    channels_concerned text NOT NULL,
    declared_impact    text NOT NULL CHECK (declared_impact IN ('faible', 'moyen', 'élevé')),
    description        text,
    declared_at        timestamptz NOT NULL DEFAULT now(),
    visibility         text NOT NULL CHECK (visibility IN ('publié_immédiatement', 'soumis_validation', 'organisation_uniquement')),
    validation_status  text NOT NULL DEFAULT 'en_attente' CHECK (validation_status IN ('approuvé', 'rejeté', 'en_attente')),
    validated_by       text REFERENCES users (user_id),
    validated_at       timestamptz,
    CHECK (end_datetime >= start_datetime)
);
CREATE INDEX IF NOT EXISTS declared_events_bank_idx ON declared_events (bank_id);

CREATE SEQUENCE IF NOT EXISTS audit_seq START 1;
CREATE TABLE IF NOT EXISTS event_audit_log (
    audit_id         text PRIMARY KEY DEFAULT ('AUD_' || lpad(nextval('audit_seq')::text, 5, '0')),
    entity_type      text NOT NULL CHECK (entity_type IN ('calendar_event', 'declared_event')),
    entity_id        text NOT NULL,
    action           text NOT NULL CHECK (action IN ('CREATE', 'UPDATE', 'APPROVE', 'REJECT')),
    actor_user_id    text NOT NULL,
    action_timestamp timestamptz NOT NULL DEFAULT now(),
    field_changed    text,
    old_value        text,
    new_value        text,
    comment          text
);
CREATE INDEX IF NOT EXISTS audit_entity_idx ON event_audit_log (entity_type, entity_id);

CREATE TABLE IF NOT EXISTS alerts (
    alert_id         bigserial PRIMARY KEY,
    bank_id          text NOT NULL REFERENCES banks (bank_id),
    channel          text NOT NULL,
    alert_type       text NOT NULL DEFAULT 'expected volume peak'
                     CHECK (alert_type IN ('expected volume peak', 'capacity watch')),
    priority         text NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
    horizon_h        integer NOT NULL,
    peak_hour        timestamptz NOT NULL,
    forecast_p50     numeric,
    forecast_p90     numeric,
    normal_level     numeric,
    peak_probability numeric,
    message          text NOT NULL,
    reason           text,
    suggested_action text,
    status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged')),
    created_at       timestamptz NOT NULL DEFAULT now(),
    acknowledged_by  text REFERENCES users (user_id),
    acknowledged_at  timestamptz
);
CREATE INDEX IF NOT EXISTS alerts_bank_idx ON alerts (bank_id, status);

CREATE TABLE IF NOT EXISTS settings (
    setting_id bigserial PRIMARY KEY,
    bank_id    text REFERENCES banks (bank_id),          -- NULL = network-wide setting
    key        text NOT NULL,
    value      jsonb NOT NULL,
    updated_by text REFERENCES users (user_id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT settings_scope_key UNIQUE NULLS NOT DISTINCT (bank_id, key)
);
