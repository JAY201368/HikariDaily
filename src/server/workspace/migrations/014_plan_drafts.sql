ALTER TABLE plans DROP CONSTRAINT plans_version_check;
ALTER TABLE plans ADD CHECK(version>=0);
ALTER TABLE plan_revisions ADD COLUMN contributions jsonb NOT NULL DEFAULT '[]';
CREATE TABLE plan_drafts (
 owner_id uuid NOT NULL, plan_id uuid NOT NULL, base_version integer NOT NULL CHECK(base_version>=0),
 draft_version integer NOT NULL DEFAULT 1 CHECK(draft_version>0), content jsonb NOT NULL,
 contributions jsonb NOT NULL DEFAULT '[]', updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,plan_id), FOREIGN KEY(owner_id,plan_id) REFERENCES plans(owner_id,id) ON DELETE CASCADE
);
INSERT INTO plan_drafts(owner_id,plan_id,base_version,content) SELECT owner_id,id,version,data FROM plans;
CREATE TABLE plan_draft_snapshots (
 owner_id uuid NOT NULL, plan_id uuid NOT NULL, id uuid NOT NULL, base_version integer NOT NULL,
 draft_version integer NOT NULL, source_revision_id uuid, content jsonb NOT NULL, contributions jsonb NOT NULL, content_hash text NOT NULL,
 invalidated_fields text[] NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner_id,id),
 FOREIGN KEY(owner_id,plan_id) REFERENCES plans(owner_id,id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,source_revision_id) REFERENCES plan_revisions(owner_id,id) ON DELETE CASCADE
);
CREATE TABLE plan_draft_asset_refs (
 owner_id uuid NOT NULL, plan_id uuid NOT NULL, asset_id uuid NOT NULL,
 PRIMARY KEY(owner_id,plan_id,asset_id), FOREIGN KEY(owner_id,plan_id) REFERENCES plan_drafts(owner_id,plan_id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,asset_id) REFERENCES assets(owner_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE plan_snapshot_asset_refs (
 owner_id uuid NOT NULL, snapshot_id uuid NOT NULL, asset_id uuid NOT NULL,
 PRIMARY KEY(owner_id,snapshot_id,asset_id), FOREIGN KEY(owner_id,snapshot_id) REFERENCES plan_draft_snapshots(owner_id,id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,asset_id) REFERENCES assets(owner_id,id) DEFERRABLE INITIALLY DEFERRED
);
INSERT INTO plan_draft_asset_refs SELECT DISTINCT owner_id,plan_id,asset_id FROM plan_asset_refs r WHERE version=(SELECT version FROM plans p WHERE p.owner_id=r.owner_id AND p.id=r.plan_id);
ALTER TABLE agent_turns DROP CONSTRAINT agent_turns_base_version_check;
ALTER TABLE agent_turns ADD CHECK(base_version>=0);
ALTER TABLE agent_turns DROP CONSTRAINT agent_turns_proposal_base_version_check;
ALTER TABLE agent_turns ADD CHECK(proposal_base_version>=0);
ALTER TABLE agent_turns ADD COLUMN snapshot_id uuid, ADD FOREIGN KEY(owner_id,snapshot_id) REFERENCES plan_draft_snapshots(owner_id,id) ON DELETE CASCADE;
-- Preserve pre-migration proposals using the real immutable revision they were based on.
-- source_revision_id explicitly identifies this legacy saved-version origin; it is not a historical draft.
INSERT INTO plan_draft_snapshots(owner_id,plan_id,id,base_version,draft_version,source_revision_id,content,contributions,content_hash)
 SELECT t.owner_id,t.plan_id,t.id,r.version,1,r.id,r.data,'[]',encode(sha256(convert_to(r.data::text,'UTF8')),'hex')
 FROM agent_turns t JOIN plan_revisions r ON r.owner_id=t.owner_id AND r.plan_id=t.plan_id AND r.version=t.proposal_base_version;
INSERT INTO plan_snapshot_asset_refs(owner_id,snapshot_id,asset_id)
 SELECT t.owner_id,t.id,r.asset_id FROM agent_turns t JOIN plan_asset_refs r ON r.owner_id=t.owner_id AND r.plan_id=t.plan_id AND r.version=t.proposal_base_version;
UPDATE agent_turns t SET snapshot_id=t.id WHERE EXISTS(SELECT 1 FROM plan_draft_snapshots s WHERE s.owner_id=t.owner_id AND s.id=t.id);
-- Existing record cascades also honor working drafts and immutable request snapshots.
DO $$ DECLARE f regprocedure; definition text; BEGIN
 FOR f IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace=current_schema()::regnamespace AND proname IN ('retract_private_dependents','retract_private_record') LOOP
  definition=pg_get_functiondef(f);
  definition=replace(definition,'AND NOT EXISTS(SELECT 1 FROM plan_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id)',
   'AND NOT EXISTS(SELECT 1 FROM plan_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM plan_draft_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM plan_snapshot_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id)');
  EXECUTE definition;
 END LOOP;
END $$;
-- Retraction also removes durable Agent copies, including replay receipts.
CREATE FUNCTION retract_agent_private_copy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.kind NOT IN ('feedback','memory','place','spot') OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=OLD.owner_id) THEN RETURN OLD; END IF;
 UPDATE agent_turns SET result=NULL,updated_at=now() WHERE owner_id=OLD.owner_id AND result::text LIKE '%'||OLD.id::text||'%';
 UPDATE receipts SET result='{}',revoked=true WHERE owner_id=OLD.owner_id AND kind LIKE 'agent:%' AND result::text LIKE '%'||OLD.id::text||'%';
 RETURN OLD;
END;
$$;
CREATE TRIGGER records_retract_agent AFTER DELETE ON records FOR EACH ROW EXECUTE FUNCTION retract_agent_private_copy();
