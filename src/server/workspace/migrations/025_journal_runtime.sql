-- Runtime ledgers are preserved by backup-v5; older backups gain explicit defaults.
-- Immutable editions/evidence stay unchanged. Restored ledgers grant no execution lease.
CREATE SEQUENCE journal_runtime_turn_seq AS bigint;
CREATE TABLE journal_runtime_queue (
  place_id text PRIMARY KEY REFERENCES journal_places(id) ON DELETE CASCADE,
  last_turn bigint NOT NULL DEFAULT 0,
  first_waiting_at timestamptz,
  last_attempt_at timestamptz,
  last_published_at timestamptz,
  longest_success_gap_ms bigint NOT NULL DEFAULT 0,
  cancelled_ms bigint NOT NULL DEFAULT 0,
  successful_editions bigint NOT NULL DEFAULT 0,
  blocked_config_version integer
);
CREATE TABLE journal_refresh_requests (
  event_id text PRIMARY KEY,
  place_id text NOT NULL,
  local_date date NOT NULL,
  reason text NOT NULL,
  event_key text NOT NULL,
  original_identity text NOT NULL,
  latest_evidence_id text NOT NULL,
  check_sequence bigint NOT NULL,
  generation_version bigint NOT NULL,
  generation_identity text,
  generation_evidence_id text,
  requested_at timestamptz NOT NULL,
  consumed_at timestamptz,
  result_evidence_id text,
  result_job_id uuid,
  FOREIGN KEY(place_id,local_date) REFERENCES journal_days(place_id,local_date) ON DELETE CASCADE
);
CREATE INDEX journal_refresh_waiting ON journal_refresh_requests(requested_at) WHERE consumed_at IS NULL;
CREATE TABLE journal_reuse_audits (
  id text PRIMARY KEY,
  place_id text NOT NULL,
  local_date date NOT NULL,
  original_identity text NOT NULL,
  check_sequence bigint NOT NULL,
  evidence_id text NOT NULL,
  projected_event text NOT NULL,
  version text NOT NULL,
  applicable boolean NOT NULL,
  reasons jsonb NOT NULL,
  references_map jsonb NOT NULL,
  assessed_at timestamptz NOT NULL,
  FOREIGN KEY(place_id,local_date) REFERENCES journal_days(place_id,local_date) ON DELETE CASCADE
);
CREATE TRIGGER journal_reuse_audits_immutable BEFORE UPDATE OR DELETE ON journal_reuse_audits FOR EACH ROW EXECUTE FUNCTION journal_immutable();
CREATE TABLE journal_runtime_control (
  id text PRIMARY KEY CHECK(id='worker'),
  wake_requested_at timestamptz NOT NULL,
  acknowledged_at timestamptz
);

-- Extra source-expiry checks do not rewrite the original hourly check/receipt.
ALTER TABLE journal_checks ADD COLUMN check_revision integer NOT NULL DEFAULT 0 CHECK(check_revision>=0);
ALTER TABLE journal_checks ADD COLUMN recheck_of_sequence bigint;
ALTER TABLE journal_checks ADD COLUMN recheck_event text;
ALTER TABLE journal_checks ADD COLUMN recheck_reason text;
ALTER TABLE journal_checks DROP CONSTRAINT journal_checks_place_id_local_date_check_hour_key;
ALTER TABLE journal_checks ADD UNIQUE(place_id,local_date,check_hour,check_revision);
ALTER TABLE journal_checks ADD UNIQUE(place_id,local_date,recheck_event);
ALTER TABLE journal_checks ADD CHECK((check_revision=0 AND recheck_of_sequence IS NULL AND recheck_event IS NULL AND recheck_reason IS NULL) OR (check_revision>0 AND recheck_of_sequence IS NOT NULL AND recheck_event IS NOT NULL AND recheck_reason IS NOT NULL));

ALTER TABLE journal_checks ADD CHECK(recheck_event IS NULL OR (recheck_event ~ '^[a-f0-9]{64}$' AND recheck_reason ~ '^[a-f0-9]{64}$'));
