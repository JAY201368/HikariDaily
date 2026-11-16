-- Shared public records have no owner/account foreign keys or credential columns.
CREATE SEQUENCE journal_fence_seq AS bigint;
CREATE TABLE journal_places (
  id text PRIMARY KEY,
  target jsonb NOT NULL,
  pinned boolean NOT NULL DEFAULT false,
  last_visited_at timestamptz,
  active_until timestamptz
);
CREATE TABLE journal_days (
  place_id text NOT NULL REFERENCES journal_places(id),
  local_date date NOT NULL,
  check_sequence bigint NOT NULL DEFAULT 0,
  latest_check_sequence bigint NOT NULL DEFAULT 0,
  latest_evidence_id text,
  generation_version bigint NOT NULL DEFAULT 0,
  desired_identity text,
  head_id uuid,
  weather_checked_at timestamptz,
  PRIMARY KEY(place_id,local_date),
  CHECK (latest_check_sequence <= check_sequence)
);
CREATE TABLE journal_checks (
  id uuid PRIMARY KEY,
  place_id text NOT NULL,
  local_date date NOT NULL,
  check_hour integer NOT NULL CHECK(check_hour BETWEEN 0 AND 23),
  sequence bigint NOT NULL,
  checked_at timestamptz,
  evidence_id text,
  UNIQUE(place_id,local_date,check_hour),
  UNIQUE(place_id,local_date,sequence),
  FOREIGN KEY(place_id,local_date) REFERENCES journal_days(place_id,local_date)
);
CREATE TABLE journal_evidence (
  id text PRIMARY KEY,
  place_id text NOT NULL,
  local_date date NOT NULL,
  source_identity text NOT NULL,
  weather jsonb NOT NULL,
  analysis jsonb NOT NULL,
  projection jsonb NOT NULL,
  captured_at timestamptz NOT NULL,
  FOREIGN KEY(place_id,local_date) REFERENCES journal_days(place_id,local_date)
);
ALTER TABLE journal_days ADD FOREIGN KEY(latest_evidence_id) REFERENCES journal_evidence(id);
ALTER TABLE journal_checks ADD FOREIGN KEY(evidence_id) REFERENCES journal_evidence(id);
CREATE TABLE journal_jobs (
  id uuid PRIMARY KEY,
  place_id text NOT NULL,
  local_date date NOT NULL,
  kind text NOT NULL CHECK(kind IN ('check','generate')),
  dedupe_key text NOT NULL,
  target_identity text,
  check_id uuid REFERENCES journal_checks(id),
  generation_version bigint,
  evidence_id text REFERENCES journal_evidence(id),
  versions jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','retry_wait','failed','superseded','completed','generating','validating','ready','published')),
  attempt integer NOT NULL DEFAULT 0 CHECK(attempt BETWEEN 0 AND 4),
  retry_cycle integer NOT NULL DEFAULT 0 CHECK(retry_cycle >= 0),
  fence bigint NOT NULL DEFAULT 0,
  lease_token uuid,
  lease_expires_at timestamptz,
  available_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  failure jsonb,
  UNIQUE(place_id,local_date,kind,dedupe_key),
  FOREIGN KEY(place_id,local_date) REFERENCES journal_days(place_id,local_date),
  CHECK ((kind='check' AND check_id IS NOT NULL AND generation_version IS NULL AND evidence_id IS NULL AND versions IS NULL AND target_identity IS NULL)
    OR (kind='generate' AND check_id IS NULL AND generation_version IS NOT NULL AND evidence_id IS NOT NULL AND versions IS NOT NULL AND target_identity IS NOT NULL)),
  CHECK ((status IN ('leased','generating','validating','ready')) = (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK ((kind='check' AND status NOT IN ('generating','validating','ready','published')) OR (kind='generate' AND status <> 'completed'))
);
CREATE INDEX journal_runnable_jobs ON journal_jobs(available_at,created_at) WHERE status NOT IN ('completed','published','superseded','failed');
CREATE TABLE journal_attempts (
  job_id uuid NOT NULL REFERENCES journal_jobs(id),
  attempt integer NOT NULL,
  retry_cycle integer NOT NULL,
  fence bigint NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  outcome text CHECK(outcome IN ('completed','published','failed','retry_wait','lease_expired','superseded','restored')),
  failure jsonb,
  PRIMARY KEY(job_id,retry_cycle,attempt),
  UNIQUE(fence)
);
CREATE TABLE journal_candidates (
  job_id uuid NOT NULL REFERENCES journal_jobs(id),
  fence bigint NOT NULL,
  digest text NOT NULL,
  payload jsonb NOT NULL,
  content_generated_at timestamptz NOT NULL,
  saved_at timestamptz NOT NULL,
  validation text NOT NULL CHECK(validation IN ('pending','passed','failed')),
  validation_version text,
  validated_at timestamptz,
  PRIMARY KEY(job_id,fence),
  CHECK ((validation='pending') = (validated_at IS NULL)),
  CHECK (validation <> 'passed' OR validation_version IS NOT NULL)
);
CREATE TABLE journal_editions (
  id uuid PRIMARY KEY,
  place_id text NOT NULL,
  local_date date NOT NULL,
  edition integer NOT NULL CHECK(edition > 0),
  job_id uuid NOT NULL REFERENCES journal_jobs(id),
  operation_id uuid NOT NULL UNIQUE,
  generation_version bigint NOT NULL,
  identity text NOT NULL,
  evidence_id text NOT NULL REFERENCES journal_evidence(id),
  digest text NOT NULL,
  payload jsonb NOT NULL,
  content_generated_at timestamptz NOT NULL,
  weather_checked_at timestamptz NOT NULL,
  published_at timestamptz NOT NULL,
  validation_version text NOT NULL,
  validated_at timestamptz NOT NULL,
  UNIQUE(place_id,local_date,edition),
  UNIQUE(place_id,local_date,generation_version),
  FOREIGN KEY(place_id,local_date) REFERENCES journal_days(place_id,local_date)
);
ALTER TABLE journal_days ADD FOREIGN KEY(head_id) REFERENCES journal_editions(id);
-- Immutability is enforced below the adapter as well as by its API.
CREATE FUNCTION journal_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'journal immutable record' USING ERRCODE='55000'; END $$;
CREATE TRIGGER journal_editions_immutable BEFORE UPDATE OR DELETE ON journal_editions FOR EACH ROW EXECUTE FUNCTION journal_immutable();
CREATE TRIGGER journal_evidence_immutable BEFORE UPDATE OR DELETE ON journal_evidence FOR EACH ROW EXECUTE FUNCTION journal_immutable();

-- Cross-place/date references are invalid even for an operator import.
ALTER TABLE journal_evidence ADD UNIQUE(id,place_id,local_date);
ALTER TABLE journal_checks ADD UNIQUE(id,place_id,local_date);
ALTER TABLE journal_jobs ADD UNIQUE(id,place_id,local_date);
ALTER TABLE journal_editions ADD UNIQUE(id,place_id,local_date);
ALTER TABLE journal_days ADD FOREIGN KEY(latest_evidence_id,place_id,local_date) REFERENCES journal_evidence(id,place_id,local_date);
ALTER TABLE journal_checks ADD FOREIGN KEY(evidence_id,place_id,local_date) REFERENCES journal_evidence(id,place_id,local_date);
ALTER TABLE journal_jobs ADD FOREIGN KEY(evidence_id,place_id,local_date) REFERENCES journal_evidence(id,place_id,local_date);
ALTER TABLE journal_jobs ADD FOREIGN KEY(check_id,place_id,local_date) REFERENCES journal_checks(id,place_id,local_date);
ALTER TABLE journal_editions ADD FOREIGN KEY(evidence_id,place_id,local_date) REFERENCES journal_evidence(id,place_id,local_date);
ALTER TABLE journal_editions ADD FOREIGN KEY(job_id,place_id,local_date) REFERENCES journal_jobs(id,place_id,local_date);
ALTER TABLE journal_days ADD FOREIGN KEY(head_id,place_id,local_date) REFERENCES journal_editions(id,place_id,local_date);
