-- Retract source dependencies while the parent still exists, before its FK cascade snapshots rows.
CREATE OR REPLACE FUNCTION revoke_deleted_plan_receipts() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE private_source records%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM accounts WHERE id=OLD.owner_id) THEN RETURN OLD; END IF;
 FOR private_source IN SELECT * FROM records WHERE owner_id=OLD.owner_id AND plan_id=OLD.id
 LOOP
  DELETE FROM records WHERE owner_id=OLD.owner_id AND kind=private_source.kind AND id=private_source.id;
 END LOOP;
 UPDATE receipts SET result='{}',revoked=true,plan_id=NULL WHERE owner_id=OLD.owner_id AND plan_id=OLD.id;
 RETURN OLD;
END;
$$;
