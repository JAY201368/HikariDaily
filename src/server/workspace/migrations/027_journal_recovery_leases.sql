-- Generation leases above the model attempt cap can only continue a saved
-- candidate. The worker's transitions and dispatch guard enforce that cap.
ALTER TABLE journal_jobs DROP CONSTRAINT journal_jobs_attempt_check;
ALTER TABLE journal_jobs ADD CHECK (
  attempt >= 0 AND (attempt <= 4 OR
    (kind='generate' AND status IN ('leased','ready','failed','superseded','published')))
);
