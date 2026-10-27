CREATE TABLE library_dependencies (
 owner_id uuid NOT NULL, kind text NOT NULL, resource_id uuid NOT NULL,
 source_kind text NOT NULL, source_id uuid NOT NULL, source_version integer NOT NULL CHECK(source_version>0),
 PRIMARY KEY(owner_id,kind,resource_id,source_kind,source_id),
 FOREIGN KEY(owner_id,kind,resource_id) REFERENCES records(owner_id,kind,id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,source_kind,source_id) REFERENCES records(owner_id,kind,id) ON DELETE CASCADE,
 CHECK(kind IN ('memory','place','spot')), CHECK(source_kind IN ('feedback','memory','place','spot')),
 CHECK(kind<>source_kind OR resource_id<>source_id)
);
CREATE INDEX library_dependencies_source ON library_dependencies(owner_id,source_kind,source_id);
CREATE TABLE library_versions (
 owner_id uuid NOT NULL, kind text NOT NULL, resource_id uuid NOT NULL, version integer NOT NULL,
 data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,kind,resource_id,version),
 FOREIGN KEY(owner_id,kind,resource_id) REFERENCES records(owner_id,kind,id) ON DELETE CASCADE
);
-- Cascades from plan/account deletion must enforce the same privacy boundary as explicit service deletion.
CREATE FUNCTION retract_private_record() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE images uuid[];
BEGIN
 IF OLD.kind NOT IN ('feedback','memory','place','spot') THEN RETURN OLD; END IF;
 DELETE FROM records r USING library_dependencies d
  WHERE d.owner_id=OLD.owner_id AND d.source_kind=OLD.kind AND d.source_id=OLD.id
   AND r.owner_id=d.owner_id AND r.kind=d.kind AND r.id=d.resource_id;
 UPDATE receipts SET result='{}',revoked=true
  WHERE owner_id=OLD.owner_id AND resource_id=OLD.id AND (kind LIKE 'feedback:%' OR kind LIKE 'library:%');
 SELECT array_agg(asset_id) INTO images FROM record_asset_refs
  WHERE owner_id=OLD.owner_id AND kind=OLD.kind AND resource_id=OLD.id;
 DELETE FROM record_asset_refs WHERE owner_id=OLD.owner_id AND kind=OLD.kind AND resource_id=OLD.id;
 IF images IS NOT NULL THEN
  WITH removed AS (
   DELETE FROM assets a WHERE a.owner_id=OLD.owner_id AND a.id=ANY(images)
    AND NOT EXISTS(SELECT 1 FROM record_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id)
    AND NOT EXISTS(SELECT 1 FROM plan_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) RETURNING id
  ) UPDATE receipts SET result='{}',revoked=true
   WHERE owner_id=OLD.owner_id AND kind LIKE 'asset:%' AND resource_id IN (SELECT id FROM removed);
 END IF;
 RETURN OLD;
END;
$$;
CREATE TRIGGER records_retract_private BEFORE DELETE ON records FOR EACH ROW EXECUTE FUNCTION retract_private_record();
