-- Preserve running/historical V2 rows and the original migration. Both protocols
-- use the same fenced run identity and the existing analysis/section/review kinds.
ALTER TABLE journal_v2_runs DROP CONSTRAINT journal_v2_runs_protocol_version_check;
ALTER TABLE journal_v2_runs ADD CONSTRAINT journal_v2_runs_protocol_version_check
    CHECK (protocol_version IN ('journal-pipeline-v2', 'journal-pipeline-v3'));
