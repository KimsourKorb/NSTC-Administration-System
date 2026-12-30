-- Official lists (បញ្ជីរាយនាម) of a federation's coaches, assistant coaches and athletes, as Excel.
-- Coaches get a team like athletes (ឈុតធំ / ជម្រើសជាតិ = senior, ថ្នាល = development), so lists can be made per team.
ALTER TABLE coaches ADD COLUMN level text CHECK (level IN ('senior', 'development'));
CREATE INDEX coaches_level_idx ON coaches(level);

-- lists.manage: the yearly wording printed on the lists (year, championship titles). Super and System Administrators.
-- On a new database the roles do not exist yet; the seed step grants them from the role definitions.
INSERT INTO permissions(module, action) VALUES ('lists', 'manage') ON CONFLICT (module, action) DO NOTHING;
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
 WHERE r.key IN ('super_admin', 'system_admin') AND p.module = 'lists'
ON CONFLICT DO NOTHING;
