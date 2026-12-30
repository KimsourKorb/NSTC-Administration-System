-- Importing people from the previous NSTC system (or any spreadsheet).
-- legacy_id keeps the ID a person had in the source, so running the same import again updates instead of duplicating.
ALTER TABLE athletes  ADD COLUMN legacy_id text;
ALTER TABLE coaches   ADD COLUMN legacy_id text;
ALTER TABLE officials ADD COLUMN legacy_id text;
CREATE UNIQUE INDEX athletes_legacy_id_key  ON athletes(legacy_id)  WHERE legacy_id IS NOT NULL;
CREATE UNIQUE INDEX coaches_legacy_id_key   ON coaches(legacy_id)   WHERE legacy_id IS NOT NULL;
CREATE UNIQUE INDEX officials_legacy_id_key ON officials(legacy_id) WHERE legacy_id IS NOT NULL;

-- imports.manage: Super Administrator and System Administrator.
INSERT INTO permissions(module, action) VALUES ('imports', 'manage') ON CONFLICT (module, action) DO NOTHING;
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
 WHERE r.key IN ('super_admin', 'system_admin') AND p.module = 'imports'
ON CONFLICT DO NOTHING;
