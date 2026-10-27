CREATE TABLE agent_turns (
  owner_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  id uuid NOT NULL,
  operation_id uuid NOT NULL,
  request_hash text NOT NULL,
  base_version integer NOT NULL CHECK(base_version>0),
  proposal_base_version integer NOT NULL CHECK(proposal_base_version>0),
  question text NOT NULL,
  input jsonb NOT NULL,
  status text NOT NULL CHECK(status IN ('running','completed','failed','conflicted')),
  error jsonb,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id,id),
  UNIQUE(owner_id,operation_id),
  FOREIGN KEY(owner_id,plan_id) REFERENCES plans(owner_id,id) ON DELETE CASCADE
);
CREATE INDEX agent_turns_plan ON agent_turns(owner_id,plan_id,created_at);
