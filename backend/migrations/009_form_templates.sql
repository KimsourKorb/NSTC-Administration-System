-- Printable forms: administrators upload the official contract and individual record (សលាកបត្រឯកត្តជន) forms;
-- the system fills them in from each athlete's / coach's details.

-- One row per uploaded form. The newest active row of a (doc_kind, person_group, team) slot is the one in use;
-- replaced forms are kept (is_active = false) so earlier print-outs can be traced.
CREATE TABLE form_templates (
  id            serial PRIMARY KEY,
  doc_kind      text NOT NULL CHECK (doc_kind IN ('contract', 'record')),
  person_group  text NOT NULL CHECK (person_group IN ('athlete', 'coach')),   -- coach = coaches and assistant coaches
  team          text NOT NULL CHECK (team IN ('national', 'development')),    -- ក្រុមជម្រើសជាតិ / ក្រុមកីឡាថ្នាល
  file_key      text NOT NULL,
  file_name     text NOT NULL,
  file_size     integer NOT NULL,
  file_sha256   text NOT NULL,
  page_count    integer NOT NULL,
  -- Where the form can be filled in, found by scanning the file: [{ width, height, blanks[], boxes[], photo }]
  layout        jsonb NOT NULL,
  -- Contract only: the training period printed on every contract.
  period_start  date,
  period_end    date,
  is_active     boolean NOT NULL DEFAULT true,
  uploaded_by   integer REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end IS NULL OR period_start IS NULL OR period_end >= period_start)
);
CREATE UNIQUE INDEX form_templates_active_slot ON form_templates(doc_kind, person_group, team) WHERE is_active;

-- Details asked for by the individual record and the contract that the registration form did not hold
-- (parents, ethnicity, place of birth, sizes, education, occupation, ID card, competition history…).
ALTER TABLE athletes ADD COLUMN profile jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE coaches  ADD COLUMN profile jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Permissions: forms.view (see the form library) and forms.manage (upload, replace, remove).
-- On a new database the roles do not exist yet; the seed step grants them from the role definitions.
INSERT INTO permissions(module, action) VALUES ('forms', 'view'), ('forms', 'manage') ON CONFLICT (module, action) DO NOTHING;
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
 WHERE r.key IN ('super_admin', 'system_admin') AND p.module = 'forms'
ON CONFLICT DO NOTHING;
