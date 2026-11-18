ALTER TABLE journal_attempts ADD COLUMN diagnostics jsonb
  CHECK (diagnostics IS NULL OR (jsonb_typeof(diagnostics) = 'array' AND jsonb_array_length(diagnostics) <= 64));
