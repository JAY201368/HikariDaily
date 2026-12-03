-- Migration 024 let PostgreSQL name the original two-way receipt constraint.
DO $$
DECLARE
  old_constraint name;
BEGIN
  FOR old_constraint IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'journal_checks'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%(computation_identity IS NULL) = (verification IS NULL)%'
  LOOP
    EXECUTE format('ALTER TABLE journal_checks DROP CONSTRAINT %I', old_constraint);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'journal_checks'::regclass
      AND conname = 'journal_checks_computation_requires_verification'
  ) THEN
    ALTER TABLE journal_checks ADD CONSTRAINT journal_checks_computation_requires_verification
      CHECK (computation_identity IS NULL OR verification IS NOT NULL);
  END IF;
END;
$$;
