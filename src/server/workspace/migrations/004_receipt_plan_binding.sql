ALTER TABLE receipts ADD COLUMN plan_id uuid,
 ADD FOREIGN KEY(owner_id,plan_id) REFERENCES plans(owner_id,id) ON DELETE SET NULL(plan_id);
CREATE INDEX receipts_plan ON receipts(owner_id,plan_id);
-- Preserve operation identities, remove private snapshots before the plan FK is nulled.
CREATE FUNCTION revoke_deleted_plan_receipts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE receipts SET result='{}',revoked=true WHERE owner_id=OLD.owner_id AND plan_id=OLD.id;
 RETURN OLD;
END;
$$;
CREATE TRIGGER plans_revoke_receipts BEFORE DELETE ON plans
 FOR EACH ROW EXECUTE FUNCTION revoke_deleted_plan_receipts();
