ALTER TABLE library_dependencies ADD COLUMN relation text NOT NULL DEFAULT 'derived' CHECK(relation IN ('derived','merge'));
-- A merge imports variants/photos/evidence, not ownership of the target's independent content.
CREATE FUNCTION retract_private_dependents(who uuid, source_kind_value text, source_id_value uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE target records%ROWTYPE; next_data jsonb; remaining jsonb; photos jsonb; evidence jsonb; old_images uuid[];
BEGIN
 FOR target IN SELECT r.* FROM records r JOIN library_dependencies d ON r.owner_id=d.owner_id AND r.kind=d.kind AND r.id=d.resource_id
  WHERE d.owner_id=who AND d.source_kind=source_kind_value AND d.source_id=source_id_value AND d.relation='merge'
 LOOP
  -- Withdraw stale copies of this target from any subsequent explicit merges too.
  PERFORM retract_private_dependents(who,target.kind,target.id);
  SELECT coalesce(jsonb_agg(v),'[]') INTO remaining FROM jsonb_array_elements(target.data->'mergedSources') v WHERE v->>'id'<>source_id_value::text;
  SELECT coalesce(jsonb_agg(DISTINCT v),'[]') INTO photos FROM (
   SELECT v FROM jsonb_array_elements(coalesce(target.data->'ownPhotos','[]')) v
   UNION ALL SELECT p FROM jsonb_array_elements(remaining) m CROSS JOIN LATERAL jsonb_array_elements(m->'content'->'photos') p
  ) q;
  SELECT coalesce(jsonb_agg(DISTINCT v),'[]') INTO evidence FROM (
   SELECT v FROM jsonb_array_elements(coalesce(target.data->'ownEvidence','[]')) v
   UNION ALL SELECT e FROM jsonb_array_elements(remaining) m CROSS JOIN LATERAL jsonb_array_elements(coalesce(m->'evidence','[]')) e
  ) q;
  next_data=jsonb_set(jsonb_set(jsonb_set(target.data,'{mergedSources}',remaining),'{content,photos}',photos),'{evidence}',evidence);
  UPDATE records SET version=version+1,data=next_data,updated_at=now() WHERE owner_id=who AND kind=target.kind AND id=target.id;
  DELETE FROM library_versions WHERE owner_id=who AND kind=target.kind AND resource_id=target.id;
  INSERT INTO library_versions(owner_id,kind,resource_id,version,data) VALUES(who,target.kind,target.id,target.version+1,next_data);
  UPDATE receipts SET result='{}',revoked=true,plan_id=NULL WHERE owner_id=who AND resource_id=target.id AND kind LIKE 'library:%';
  SELECT array_agg(asset_id) INTO old_images FROM record_asset_refs WHERE owner_id=who AND kind=target.kind AND resource_id=target.id;
  DELETE FROM record_asset_refs WHERE owner_id=who AND kind=target.kind AND resource_id=target.id;
  INSERT INTO record_asset_refs(owner_id,kind,resource_id,asset_id) SELECT who,target.kind,target.id,v::uuid FROM jsonb_array_elements_text(photos) v;
  WITH removed AS (DELETE FROM assets a WHERE a.owner_id=who AND a.id=ANY(coalesce(old_images,'{}'::uuid[]))
   AND NOT EXISTS(SELECT 1 FROM record_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id)
   AND NOT EXISTS(SELECT 1 FROM plan_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) RETURNING id)
   UPDATE receipts SET result='{}',revoked=true,plan_id=NULL WHERE owner_id=who AND kind LIKE 'asset:%' AND resource_id IN (SELECT id FROM removed);
 END LOOP;
 DELETE FROM library_dependencies WHERE owner_id=who AND source_kind=source_kind_value AND source_id=source_id_value AND relation='merge';
 -- Delete individually: a dependency may transitively include a later row in this same set.
 FOR target IN SELECT r.* FROM records r JOIN library_dependencies d ON r.owner_id=d.owner_id AND r.kind=d.kind AND r.id=d.resource_id
  WHERE d.owner_id=who AND d.source_kind=source_kind_value AND d.source_id=source_id_value AND d.relation='derived'
 LOOP
  DELETE FROM records WHERE owner_id=who AND kind=target.kind AND id=target.id;
 END LOOP;
END;
$$;
CREATE OR REPLACE FUNCTION retract_private_record() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE images uuid[];
BEGIN
 IF OLD.kind NOT IN ('feedback','memory','place','spot') OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=OLD.owner_id) THEN RETURN OLD; END IF;
 PERFORM retract_private_dependents(OLD.owner_id,OLD.kind,OLD.id);
 UPDATE receipts SET result='{}',revoked=true,plan_id=NULL
  WHERE owner_id=OLD.owner_id AND resource_id=OLD.id AND (kind LIKE 'feedback:%' OR kind LIKE 'library:%');
 SELECT array_agg(asset_id) INTO images FROM record_asset_refs WHERE owner_id=OLD.owner_id AND kind=OLD.kind AND resource_id=OLD.id;
 DELETE FROM record_asset_refs WHERE owner_id=OLD.owner_id AND kind=OLD.kind AND resource_id=OLD.id;
 WITH removed AS (DELETE FROM assets a WHERE a.owner_id=OLD.owner_id AND a.id=ANY(coalesce(images,'{}'::uuid[]))
   AND NOT EXISTS(SELECT 1 FROM record_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id)
   AND NOT EXISTS(SELECT 1 FROM plan_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) RETURNING id)
  UPDATE receipts SET result='{}',revoked=true,plan_id=NULL WHERE owner_id=OLD.owner_id AND kind LIKE 'asset:%' AND resource_id IN (SELECT id FROM removed);
 RETURN OLD;
END;
$$;
