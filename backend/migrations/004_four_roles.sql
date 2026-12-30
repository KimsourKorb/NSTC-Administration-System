-- Reduce the default roles to four: Super Administrator, System Administrator, Organization Representative, Inspector.
-- Only runs on databases that still have the earlier default roles (a new database gets the four roles from the seed).
-- Users keep access: department admins, managers, staff and data-entry officers become Representatives;
-- report viewers become Inspectors. Custom roles created by administrators are not touched.
DO $$
DECLARE
  rep_id integer;
  insp_id integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM roles WHERE key IN ('department_admin', 'department_manager', 'government_staff', 'data_entry_officer', 'report_viewer')) THEN
    RETURN;
  END IF;

  INSERT INTO roles(key, name_km, name_en, description, scope, is_system, is_protected, requires_mfa) VALUES
    ('representative', 'អ្នកតំណាងអង្គភាព', 'Organization Representative',
     'The account given to an organization. Registers and updates its own athletes, coaches, documents and events; new records wait for approval.',
     'department', true, false, false),
    ('inspector', 'អ្នកត្រួតពិនិត្យ', 'Inspector',
     'Read-only access to all records, reports and the audit log, with report export.',
     'system', true, false, false)
  ON CONFLICT (key) DO NOTHING;

  SELECT id INTO rep_id FROM roles WHERE key = 'representative';
  SELECT id INTO insp_id FROM roles WHERE key = 'inspector';

  INSERT INTO role_permissions(role_id, permission_id)
    SELECT rep_id, p.id FROM permissions p WHERE p.code = ANY (ARRAY[
      'dashboard.view', 'departments.view', 'sports.view',
      'athletes.view', 'athletes.create', 'athletes.edit', 'athletes.export',
      'coaches.view', 'coaches.create', 'coaches.edit', 'coaches.export',
      'documents.view', 'documents.create', 'documents.edit', 'documents.export',
      'events.view', 'events.create', 'events.edit', 'reports.view', 'reports.export'])
  ON CONFLICT DO NOTHING;
  INSERT INTO role_permissions(role_id, permission_id)
    SELECT insp_id, p.id FROM permissions p WHERE p.code = ANY (ARRAY[
      'dashboard.view', 'departments.view', 'sports.view', 'athletes.view', 'coaches.view', 'documents.view',
      'events.view', 'reports.view', 'reports.export', 'audit.view'])
  ON CONFLICT DO NOTHING;

  UPDATE users SET role_id = rep_id
   WHERE role_id IN (SELECT id FROM roles WHERE key IN ('department_admin', 'department_manager', 'government_staff', 'data_entry_officer'));
  UPDATE users SET role_id = insp_id
   WHERE role_id IN (SELECT id FROM roles WHERE key = 'report_viewer');

  DELETE FROM roles WHERE key IN ('department_admin', 'department_manager', 'government_staff', 'data_entry_officer', 'report_viewer');
END $$;
