ALTER TABLE receipts ADD COLUMN request_hash text;
CREATE TABLE plans (
 owner_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0), generation integer NOT NULL DEFAULT 1,
 data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,id)
);
CREATE INDEX plans_owner_updated ON plans(owner_id,updated_at DESC,id);
CREATE TABLE plan_revisions (
 owner_id uuid NOT NULL, plan_id uuid NOT NULL, id uuid NOT NULL, version integer NOT NULL,
 base_version integer NOT NULL, operation_id uuid NOT NULL, actor text NOT NULL CHECK(actor IN ('user','agent')),
 action text NOT NULL, source_revision_id uuid, before_data jsonb, data jsonb NOT NULL, diff jsonb NOT NULL, conflicts jsonb NOT NULL DEFAULT '[]',
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner_id,plan_id,version), UNIQUE(owner_id,id),
 FOREIGN KEY(owner_id,plan_id) REFERENCES plans(owner_id,id) ON DELETE CASCADE
);
CREATE TABLE plan_asset_refs (
 owner_id uuid NOT NULL, plan_id uuid NOT NULL, version integer NOT NULL, asset_id uuid NOT NULL,
 PRIMARY KEY(owner_id,plan_id,version,asset_id),
 FOREIGN KEY(owner_id,plan_id,version) REFERENCES plan_revisions(owner_id,plan_id,version) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,asset_id) REFERENCES assets(owner_id,id) ON DELETE RESTRICT
);
CREATE INDEX plan_asset_refs_asset ON plan_asset_refs(owner_id,asset_id);
-- Successors MUST set plan_id on every plan-derived row. The composite FK enforces ownership and deletion.
ALTER TABLE records ADD COLUMN plan_id uuid, ADD FOREIGN KEY(owner_id,plan_id) REFERENCES plans(owner_id,id) ON DELETE CASCADE;
ALTER TABLE jobs ADD COLUMN plan_id uuid, ADD FOREIGN KEY(owner_id,plan_id) REFERENCES plans(owner_id,id) ON DELETE CASCADE;
ALTER TABLE notifications ADD COLUMN plan_id uuid, ADD FOREIGN KEY(owner_id,plan_id) REFERENCES plans(owner_id,id) ON DELETE CASCADE;
CREATE INDEX records_plan ON records(owner_id,plan_id);
CREATE INDEX jobs_plan ON jobs(owner_id,plan_id);
CREATE INDEX notifications_plan ON notifications(owner_id,plan_id);
