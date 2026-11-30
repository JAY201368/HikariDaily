CREATE TABLE IF NOT EXISTS journal_v2_runs (
  run_id uuid PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES journal_jobs(id),
  place_id text NOT NULL,
  local_date text NOT NULL,
  generation_version bigint NOT NULL CHECK (generation_version > 0),
  evidence_id text NOT NULL,
  config_version integer NOT NULL CHECK (config_version > 0),
  knowledge_digest text NOT NULL,
  protocol_version text NOT NULL CHECK (protocol_version = 'journal-pipeline-v2'),
  deadline_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','assembled','completed','failed','superseded')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  brief_digest text,
  analysis_json jsonb,
  editorial_plan_json jsonb,
  stable_prefix_digest text,
  technical_retries_used integer NOT NULL DEFAULT 0 CHECK (technical_retries_used BETWEEN 0 AND 3),
  retry_not_before_at timestamptz,
  fallback_section_ids text[] NOT NULL DEFAULT '{}',
  usage_summary jsonb NOT NULL DEFAULT '{"calls":0,"inputTokens":null,"cachedInputTokens":null,"outputTokens":null,"providerMs":0,"unknownUsageCalls":0}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(brief_digest, analysis_json, editorial_plan_json, stable_prefix_digest) IN (0,4)),
  CHECK (cardinality(fallback_section_ids) <= 3)
);

-- A failed exact identity remains in this index so reopening cannot reset its budget.
CREATE UNIQUE INDEX IF NOT EXISTS journal_v2_resumable_run
  ON journal_v2_runs (place_id, local_date, generation_version, evidence_id, config_version, knowledge_digest, protocol_version, job_id)
  WHERE status IN ('running','assembled','failed');

CREATE TABLE IF NOT EXISTS journal_v2_items (
  run_id uuid NOT NULL REFERENCES journal_v2_runs(run_id) ON DELETE CASCADE,
  item_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('analysis','section','review')),
  group_id text,
  state text NOT NULL CHECK (state IN ('PENDING','ACCEPTED','REPAIR_PENDING','FALLBACK_READY','FAILED')),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  repair_count integer NOT NULL DEFAULT 0 CHECK (repair_count BETWEEN 0 AND 2),
  payload_json jsonb,
  issues_json jsonb NOT NULL DEFAULT '[]',
  content_digest text,
  last_model text,
  last_usage jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, item_key)
);
