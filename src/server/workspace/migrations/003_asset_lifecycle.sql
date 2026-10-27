-- Preserve operation tombstones and protect historical/record image references across owner cascades.
ALTER TABLE receipts ADD COLUMN revoked boolean NOT NULL DEFAULT false;
ALTER TABLE plan_asset_refs DROP CONSTRAINT plan_asset_refs_owner_id_asset_id_fkey;
ALTER TABLE plan_asset_refs ADD CONSTRAINT plan_asset_refs_owner_id_asset_id_fkey
 FOREIGN KEY(owner_id,asset_id) REFERENCES assets(owner_id,id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE record_asset_refs (
 owner_id uuid NOT NULL, kind text NOT NULL, resource_id uuid NOT NULL, asset_id uuid NOT NULL,
 PRIMARY KEY(owner_id,kind,resource_id,asset_id),
 FOREIGN KEY(owner_id,kind,resource_id) REFERENCES records(owner_id,kind,id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,asset_id) REFERENCES assets(owner_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX record_asset_refs_asset ON record_asset_refs(owner_id,asset_id);
