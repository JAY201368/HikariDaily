-- Extraction/proposal receipts also contain candidate snapshots under a different resource identity.
CREATE FUNCTION revoke_private_candidate_receipts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.kind NOT IN ('memory','place','spot') OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=OLD.owner_id) THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND OLD.data->'content'=NEW.data->'content' AND OLD.data->'mergedSources'=NEW.data->'mergedSources' AND NEW.data->>'status'<>'withdrawn' THEN RETURN NEW; END IF;
 UPDATE receipts SET result='{}',revoked=true,plan_id=NULL WHERE owner_id=OLD.owner_id AND (
  (kind='feedback:extract' AND result->'candidates' @> jsonb_build_array(jsonb_build_object('id',OLD.id))) OR
  (kind='library:propose' AND result @> jsonb_build_array(jsonb_build_object('id',OLD.id)))
 );
 IF TG_OP='UPDATE' THEN RETURN NEW; END IF;
 RETURN OLD;
END;
$$;
CREATE TRIGGER records_revoke_candidate_receipts BEFORE DELETE OR UPDATE OF data ON records
 FOR EACH ROW EXECUTE FUNCTION revoke_private_candidate_receipts();
