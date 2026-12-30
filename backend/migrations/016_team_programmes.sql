-- Team programmes per season, e.g. ក្រុមកីឡាជម្រើសជាតិ (2026). People are registered to them separately from their own
-- team field, so one person can be on several, and past seasons stay on record. The People list filters by them.
CREATE TABLE team_programmes (
  id          serial PRIMARY KEY,
  team        text NOT NULL CHECK (team IN ('national', 'development', 'youth_para', 'national_para')),
  season      smallint NOT NULL CHECK (season BETWEEN 2000 AND 2100),
  created_by  integer REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team, season)
);
INSERT INTO team_programmes(team, season) VALUES ('national', 2026), ('development', 2026), ('youth_para', 2026), ('national_para', 2026);

CREATE TABLE programme_people (
  programme_id integer NOT NULL REFERENCES team_programmes(id) ON DELETE RESTRICT,
  person_type  text NOT NULL CHECK (person_type IN ('athlete', 'coach', 'official')),
  person_id    integer NOT NULL,
  added_by     integer REFERENCES users(id) ON DELETE SET NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (programme_id, person_type, person_id)
);
CREATE INDEX programme_people_person_idx ON programme_people(person_type, person_id);

-- teams.manage: add the next season's teams. Super and System Administrators.
INSERT INTO permissions(module, action) VALUES ('teams', 'manage') ON CONFLICT (module, action) DO NOTHING;
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
 WHERE r.key IN ('super_admin', 'system_admin') AND p.module = 'teams'
ON CONFLICT DO NOTHING;
