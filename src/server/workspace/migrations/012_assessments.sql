-- Runtime lease metadata is deliberately outside the credential-free immutable job payload.
ALTER TABLE jobs ADD COLUMN reason text NOT NULL DEFAULT '', ADD COLUMN last_error jsonb;
CREATE INDEX assessment_jobs_ready ON jobs(due_at,owner_id) WHERE kind='assessment' AND status IN ('pending','retry','running');
CREATE UNIQUE INDEX assessment_job_result ON records(owner_id,(data->>'jobId')) WHERE kind='assessment';
CREATE INDEX assessment_history ON records(owner_id,plan_id,created_at DESC) WHERE kind='assessment';
CREATE INDEX notification_unread ON notifications(owner_id,created_at DESC) WHERE read_at IS NULL;
