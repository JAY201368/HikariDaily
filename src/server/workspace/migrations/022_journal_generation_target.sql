-- Latest hourly observations and a still-applicable generation target are independent.
ALTER TABLE journal_days ADD COLUMN generation_evidence_id text;
UPDATE journal_days d SET generation_evidence_id=j.evidence_id
FROM journal_jobs j WHERE j.place_id=d.place_id AND j.local_date=d.local_date
  AND j.kind='generate' AND j.generation_version=d.generation_version
  AND j.target_identity=d.desired_identity AND j.evidence_id=d.latest_evidence_id;
-- A pre-022 invalidated target must not become current again during upgrade.
UPDATE journal_days SET desired_identity=NULL WHERE generation_evidence_id IS NULL;
ALTER TABLE journal_days ADD CHECK ((desired_identity IS NULL) = (generation_evidence_id IS NULL));
ALTER TABLE journal_days ADD FOREIGN KEY(generation_evidence_id,place_id,local_date)
  REFERENCES journal_evidence(id,place_id,local_date);
ALTER TABLE journal_jobs ADD UNIQUE(place_id,local_date,generation_version);
ALTER TABLE journal_jobs ADD UNIQUE(place_id,local_date,generation_version,target_identity,evidence_id);
ALTER TABLE journal_days ADD FOREIGN KEY(place_id,local_date,generation_version,desired_identity,generation_evidence_id)
  REFERENCES journal_jobs(place_id,local_date,generation_version,target_identity,evidence_id)
  DEFERRABLE INITIALLY DEFERRED;
