-- Independent enhanced-weather runtime. Legacy source_cache_entries are unchanged.
CREATE TABLE weather_runtime_entries (
  cache_key text PRIMARY KEY,
  record jsonb,
  fence bigint NOT NULL DEFAULT 0 CHECK (fence >= 0),
  lease_owner uuid,
  lease_until timestamptz,
  CHECK ((lease_owner IS NULL) = (lease_until IS NULL))
);
CREATE TABLE weather_runtime_accounts (account_bucket text PRIMARY KEY);
CREATE TABLE weather_runtime_usage (
  account_bucket text NOT NULL REFERENCES weather_runtime_accounts(account_bucket),
  period text NOT NULL CHECK (period IN ('minute','hour','day','month')),
  window_start timestamptz NOT NULL,
  used numeric NOT NULL CHECK (used >= 0),
  PRIMARY KEY (account_bucket, period, window_start)
);
CREATE TABLE weather_runtime_requests (
  id uuid PRIMARY KEY,
  account_bucket text NOT NULL REFERENCES weather_runtime_accounts(account_bucket),
  cache_key text NOT NULL REFERENCES weather_runtime_entries(cache_key),
  fence bigint NOT NULL,
  request_kind text NOT NULL CHECK (request_kind IN ('weather','metadata')),
  state text NOT NULL CHECK (state IN ('reserved','dispatched','released')),
  units numeric NOT NULL CHECK (units > 0),
  windows jsonb NOT NULL,
  limits jsonb NOT NULL,
  reserved_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  dispatched_at timestamptz,
  completed_at timestamptz,
  outcome text,
  CHECK (outcome IS NULL OR outcome ~ '^[A-Z_]+$')
);
CREATE INDEX weather_runtime_requests_reserved ON weather_runtime_requests(account_bucket,expires_at) WHERE state='reserved';
