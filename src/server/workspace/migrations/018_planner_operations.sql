CREATE TABLE planner_operations (
  owner_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  request_hash text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, operation_id)
);
