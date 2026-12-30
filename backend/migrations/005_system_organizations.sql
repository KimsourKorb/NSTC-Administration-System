-- Built-in organizations (the NSTC itself and its admin team) that administrator accounts belong to.
-- They are created by the seed, cannot be deleted or deactivated, and do not need a sport or group type.
ALTER TABLE departments
  ADD COLUMN system_key text UNIQUE,
  ADD COLUMN is_system boolean GENERATED ALWAYS AS (system_key IS NOT NULL) STORED;
