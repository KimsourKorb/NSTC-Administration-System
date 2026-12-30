// The permission catalogue (module × action) and the default role definitions.
export const MODULES = {
  dashboard: ['view'],
  users: ['view', 'create', 'edit', 'delete', 'approve', 'export', 'manage'],
  roles: ['view', 'create', 'edit', 'delete', 'manage'],
  departments: ['view', 'create', 'edit', 'delete', 'export', 'manage'],
  sports: ['view', 'create', 'edit', 'delete'],
  athletes: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  coaches: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  officials: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  documents: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  events: ['view', 'create', 'edit', 'delete', 'manage'],
  reports: ['view', 'export'],
  audit: ['view', 'export'],
  settings: ['view', 'manage'],
  // Printable forms (contracts, individual records): the form library. Printing a person's form needs view on that person.
  forms: ['view', 'manage'],
  // ID card generator (administrators only): view = print cards, manage = card designs.
  cards: ['view', 'manage'],
  // Importing people from the previous system or a spreadsheet (administrators only).
  imports: ['manage'],
  // Official lists (Excel): anyone who can export athletes and coaches makes them; manage = the yearly wording.
  lists: ['manage'],
  // Team programmes per season (ក្រុមកីឡាជម្រើសជាតិ (2026) …): manage = add a season. Registering a person needs edit on them.
  teams: ['manage'],
  // Check-in with the QR code on the ID card: create = scan cards (attendance, meals, dormitory), view = the reports.
  checkin: ['create', 'view'],
};

export const ALL_PERMISSIONS = Object.entries(MODULES).flatMap(([m, acts]) => acts.map((a) => `${m}.${a}`));

const all = (m) => MODULES[m].map((a) => `${m}.${a}`);
const pick = (m, ...acts) => acts.map((a) => `${m}.${a}`);

export const REPRESENTATIVE_PERMISSIONS = [...pick('dashboard', 'view'), ...pick('departments', 'view'), ...pick('sports', 'view'),
  ...pick('athletes', 'view', 'create', 'edit', 'export'), ...pick('coaches', 'view', 'create', 'edit', 'export'),
  ...pick('officials', 'view', 'create', 'edit', 'export'),
  ...pick('documents', 'view', 'create', 'edit', 'export'), ...pick('events', 'view', 'create', 'edit'), ...all('reports'), ...all('checkin')];

export const INSPECTOR_PERMISSIONS = [...pick('dashboard', 'view'), ...pick('departments', 'view'), ...pick('sports', 'view'),
  ...pick('athletes', 'view'), ...pick('coaches', 'view'), ...pick('officials', 'view'), ...pick('documents', 'view'), ...pick('events', 'view'), ...all('reports'), ...pick('audit', 'view'), ...pick('checkin', 'view')];

/** Roles offered when creating a user (the Super Administrator is created from the server console only). */
export const DEFAULT_ROLES = [
  { key: 'super_admin', name_km: 'អ្នកគ្រប់គ្រងជាន់ខ្ពស់', name_en: 'Super Administrator', scope: 'system', is_protected: true, requires_mfa: true,
    description: 'Full system-wide control. Protected: cannot be modified or removed by other administrators.', permissions: ALL_PERMISSIONS },
  { key: 'system_admin', name_km: 'អ្នកគ្រប់គ្រងប្រព័ន្ធ', name_en: 'System Administrator', scope: 'system', requires_mfa: true,
    description: 'Administers users, organizations and records across the system. Cannot change roles or system settings.',
    permissions: [...pick('dashboard', 'view'), ...all('users'), ...pick('roles', 'view'), ...all('departments'), ...all('sports'),
      ...all('athletes'), ...all('coaches'), ...all('officials'), ...all('documents'), ...all('events'), ...all('reports'), ...all('audit'), ...pick('settings', 'view'), ...all('forms'), ...all('cards'), ...all('imports'), ...all('lists'), ...all('teams'), ...all('checkin')] },
  { key: 'representative', name_km: 'អ្នកតំណាងអង្គភាព', name_en: 'Organization Representative', scope: 'department',
    description: 'The account given to an organization. Registers and updates its own athletes, coaches, documents and events; new records wait for approval.',
    permissions: REPRESENTATIVE_PERMISSIONS },
  { key: 'inspector', name_km: 'អ្នកត្រួតពិនិត្យ', name_en: 'Inspector', scope: 'system',
    description: 'Read-only access to all records, reports and the audit log, with report export.',
    permissions: INSPECTOR_PERMISSIONS },
  { key: 'checkin_staff', name_km: 'បុគ្គលិកស្កេនប័ណ្ណ', name_en: 'Check-in staff', scope: 'system',
    description: 'Scans ID cards at training, the cafeteria and the dormitory desk. Sees only the name, photo and result of each scan.',
    permissions: [...pick('checkin', 'create')] },
];

/** Built-in organizations created by the seed. `code` is only used when that short name is still free. */
export const SYSTEM_ORGANIZATIONS = [
  { system_key: 'nstc_admin', code: 'ADMIN', name_km: 'មជ្ឈមណ្ឌលជាតិហ្វឹកហ្វឺនកីឡា', name_en: 'National Sports Training Centre', org_label: 'admin',
    description: 'The National Sports Training Centre. Organization for NSTC administrators and staff.' },
  { system_key: 'admin_team', code: 'ADMIN-TEAM', name_km: 'ក្រុមអ្នកគ្រប់គ្រង', name_en: 'Admin Team', org_label: 'admin',
    description: 'System administration team.' },
];
