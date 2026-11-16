-- Generation artifacts are separate from full deterministic evidence and ordinary reads.
ALTER TABLE journal_jobs ADD UNIQUE(id,evidence_id);
ALTER TABLE journal_attempts ADD UNIQUE(job_id,fence);
ALTER TABLE journal_candidates ADD UNIQUE(job_id,fence,digest);
CREATE TABLE journal_generation_analysis (
  digest text PRIMARY KEY CHECK(digest ~ '^[a-f0-9]{64}$'),
  job_id uuid NOT NULL REFERENCES journal_jobs(id),
  fence bigint NOT NULL,
  evidence_id text NOT NULL REFERENCES journal_evidence(id),
  candidate_digest text,
  payload jsonb NOT NULL,
  saved_at timestamptz NOT NULL,
  UNIQUE(job_id,fence),
  UNIQUE(digest,job_id,fence,candidate_digest),
  UNIQUE(digest,job_id,evidence_id,candidate_digest),
  FOREIGN KEY(job_id,fence,candidate_digest) REFERENCES journal_candidates(job_id,fence,digest),
  FOREIGN KEY(job_id,fence) REFERENCES journal_attempts(job_id,fence),
  FOREIGN KEY(job_id,evidence_id) REFERENCES journal_jobs(id,evidence_id)
);
CREATE TRIGGER journal_generation_analysis_immutable BEFORE UPDATE OR DELETE ON journal_generation_analysis FOR EACH ROW EXECUTE FUNCTION journal_immutable();
ALTER TABLE journal_candidates ADD COLUMN generation_analysis_digest text;
ALTER TABLE journal_editions ADD COLUMN generation_analysis_digest text;
-- Deferred to allow saving the mutually bound candidate and artifact in one transaction.
ALTER TABLE journal_candidates ADD FOREIGN KEY(generation_analysis_digest,job_id,fence,digest)
  REFERENCES journal_generation_analysis(digest,job_id,fence,candidate_digest) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE journal_editions ADD FOREIGN KEY(generation_analysis_digest,job_id,evidence_id,digest)
  REFERENCES journal_generation_analysis(digest,job_id,evidence_id,candidate_digest);
-- Candidate content/binding is immutable; only validation metadata may change.
CREATE FUNCTION journal_candidate_content_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.job_id,NEW.fence,NEW.digest,NEW.payload,NEW.content_generated_at,NEW.saved_at,NEW.generation_analysis_digest)
    IS DISTINCT FROM ROW(OLD.job_id,OLD.fence,OLD.digest,OLD.payload,OLD.content_generated_at,OLD.saved_at,OLD.generation_analysis_digest)
  THEN RAISE EXCEPTION 'journal immutable candidate content' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_candidate_content_immutable BEFORE UPDATE ON journal_candidates FOR EACH ROW EXECUTE FUNCTION journal_candidate_content_immutable();
