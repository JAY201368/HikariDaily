CREATE TABLE met_forecast_http (
  request_key text PRIMARY KEY CHECK (length(request_key) <= 160),
  entity jsonb,
  last_modified text,
  expires_at timestamptz,
  last_dispatched_at timestamptz,
  last_checked_at timestamptz,
  next_allowed_at timestamptz,
  last_error text,
  lease_owner uuid,
  lease_until timestamptz,
  fence bigint NOT NULL DEFAULT 0 CHECK (fence >= 0),
  purge_at timestamptz NOT NULL,
  CHECK ((lease_owner IS NULL) = (lease_until IS NULL))
);
CREATE INDEX met_forecast_http_purge ON met_forecast_http (purge_at);
CREATE TABLE met_forecast_days (
  request_key text NOT NULL,
  local_date date NOT NULL,
  record jsonb NOT NULL,
  purge_at timestamptz NOT NULL,
  PRIMARY KEY (request_key, local_date)
);
CREATE INDEX met_forecast_days_purge ON met_forecast_days (purge_at);
