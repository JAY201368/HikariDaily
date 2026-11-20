CREATE TABLE site_inference_profiles (
    id uuid PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (name ~ '^[A-Za-z0-9_-]{1,64}$'),
    revision integer NOT NULL CHECK (revision > 0),
    provider text CHECK (provider IN ('codex-subscription', 'openai-compatible')),
    model text,
    settings jsonb NOT NULL DEFAULT '{}'::jsonb,
    credential jsonb,
    UNIQUE (id,revision),
    CHECK ((provider IS NULL AND model IS NULL AND settings = '{}'::jsonb AND credential IS NULL)
        OR (provider IS NOT NULL AND model IS NOT NULL)),
    CHECK (provider IS NOT DISTINCT FROM 'openai-compatible' OR credential IS NULL)
);
ALTER TABLE site_inference_configs
    ADD COLUMN active_profile_id uuid,
    ADD COLUMN active_profile_revision integer,
    ADD CONSTRAINT site_inference_active_profile_fk
        FOREIGN KEY (active_profile_id,active_profile_revision) REFERENCES site_inference_profiles (id,revision)
        MATCH FULL DEFERRABLE INITIALLY DEFERRED,
    -- The migration runner rewraps and transfers the enabled legacy row before validation.
    ADD CONSTRAINT site_inference_enabled_profile CHECK (NOT enabled OR active_profile_id IS NOT NULL) NOT VALID;
