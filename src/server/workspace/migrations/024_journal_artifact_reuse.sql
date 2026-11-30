-- Immutable content-addressed objects. Compression always runs before store locks.
CREATE TABLE journal_artifact_objects (
  digest text PRIMARY KEY CHECK(digest ~ '^[a-f0-9]{64}$'),
  kind text NOT NULL CHECK(kind IN ('weather','analysis')),
  codec text NOT NULL CHECK(codec='canonical-json-gzip-v1'),
  compressed bytea NOT NULL,
  compressed_length bigint NOT NULL CHECK(compressed_length > 0),
  uncompressed_length bigint NOT NULL CHECK(uncompressed_length > 0),
  CHECK(octet_length(compressed)=compressed_length),
  UNIQUE(digest,kind)
);
CREATE TRIGGER journal_artifact_objects_immutable BEFORE UPDATE OR DELETE ON journal_artifact_objects FOR EACH ROW EXECUTE FUNCTION journal_immutable();
ALTER TABLE journal_evidence ALTER COLUMN weather DROP NOT NULL;
ALTER TABLE journal_evidence ALTER COLUMN analysis DROP NOT NULL;
ALTER TABLE journal_evidence ADD COLUMN storage_format text NOT NULL DEFAULT 'inline-v1';
ALTER TABLE journal_evidence ADD COLUMN weather_object_digest text REFERENCES journal_artifact_objects(digest);
ALTER TABLE journal_evidence ADD COLUMN analysis_object_digest text REFERENCES journal_artifact_objects(digest);
ALTER TABLE journal_evidence ADD COLUMN analysis_codec text;
ALTER TABLE journal_evidence ADD COLUMN computation_inputs jsonb;
ALTER TABLE journal_evidence ADD COLUMN computation_identity text CHECK(computation_identity ~ '^[a-f0-9]{64}$');
ALTER TABLE journal_evidence ADD CHECK (
  (storage_format='inline-v1' AND weather IS NOT NULL AND analysis IS NOT NULL AND weather_object_digest IS NULL AND analysis_object_digest IS NULL AND analysis_codec IS NULL)
  OR (storage_format='objects-v1' AND weather IS NULL AND analysis IS NULL AND weather_object_digest IS NOT NULL AND analysis_object_digest IS NOT NULL AND analysis_codec IS NOT NULL)
);
ALTER TABLE journal_evidence ADD CHECK ((computation_inputs IS NULL)=(computation_identity IS NULL));
ALTER TABLE journal_checks ADD COLUMN projection jsonb;
ALTER TABLE journal_checks ADD COLUMN computation_identity text CHECK(computation_identity ~ '^[a-f0-9]{64}$');
ALTER TABLE journal_checks ADD COLUMN verification jsonb;
ALTER TABLE journal_checks ADD COLUMN verification_digest text CHECK(verification_digest ~ '^[a-f0-9]{64}$');
ALTER TABLE journal_checks ADD CHECK ((verification IS NULL)=(verification_digest IS NULL));
ALTER TABLE journal_checks ADD CHECK ((computation_identity IS NULL)=(verification IS NULL));
ALTER TABLE journal_checks ADD CHECK (projection IS NULL OR (checked_at IS NOT NULL AND evidence_id IS NOT NULL));
