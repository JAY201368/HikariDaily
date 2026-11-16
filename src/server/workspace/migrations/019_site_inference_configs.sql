-- Independent singleton and monotonic tombstone; never tied to account deletion.
CREATE TABLE site_inference_configs (
    id text PRIMARY KEY CHECK (id = 'site'),
    version integer NOT NULL CHECK (version >= 0),
    enabled boolean NOT NULL DEFAULT false,
    provider text CHECK (provider IN ('codex-subscription', 'openai-compatible')),
    model text,
    settings jsonb NOT NULL DEFAULT '{}'::jsonb,
    credential jsonb,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (NOT enabled OR (version > 0 AND provider IS NOT NULL AND model IS NOT NULL)),
    CHECK (provider IS DISTINCT FROM 'codex-subscription' OR credential IS NULL)
);
INSERT INTO site_inference_configs (id,version,enabled) VALUES ('site',0,false);
