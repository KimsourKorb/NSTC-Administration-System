-- People registry of the original NSTC system: presidents and referees (officials), athlete level,
-- licence/passport verification, medal records and event participation.

-- Officials: federation presidents and referees. Same shape as coaches so the shared people code serves them.
CREATE TABLE officials (
  id             serial PRIMARY KEY,
  official_code  citext UNIQUE,
  role           text NOT NULL CHECK (role IN ('president', 'referee')),
  full_name_km   text NOT NULL,
  full_name_en   text NOT NULL,
  gender         text NOT NULL CHECK (gender IN ('male', 'female')),
  date_of_birth  date,
  phone          text,
  email          citext,
  department_id  integer REFERENCES departments(id) ON DELETE SET NULL,
  sport_id       integer REFERENCES sports(id) ON DELETE SET NULL,
  qualification  text,
  photo_key      text,
  joined_on      date NOT NULL DEFAULT CURRENT_DATE,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'inactive', 'archived')),
  attributes     jsonb NOT NULL DEFAULT '{}'::jsonb,
  archived_at    timestamptz,
  created_by     integer REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX officials_department_idx ON officials(department_id);
CREATE INDEX officials_role_idx ON officials(role);
CREATE TRIGGER officials_touch BEFORE UPDATE ON officials FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Athlete level: ឈុតធំ (senior / national team) or ថ្នាល (development squad).
ALTER TABLE athletes ADD COLUMN level text CHECK (level IN ('senior', 'development'));
CREATE INDEX athletes_level_idx ON athletes(level);

-- Licence / passport verification. Existing documents were entered by administrators: mark them verified.
ALTER TABLE documents DROP CONSTRAINT documents_holder_type_check;
ALTER TABLE documents ADD CONSTRAINT documents_holder_type_check CHECK (holder_type IN ('athlete', 'coach', 'official'));
ALTER TABLE documents
  ADD COLUMN verification text NOT NULL DEFAULT 'requesting' CHECK (verification IN ('requesting', 'verified', 'rejected')),
  ADD COLUMN verified_by integer REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN verified_at timestamptz,
  ADD COLUMN rejection_reason text;
UPDATE documents SET verification = 'verified', verified_at = created_at;

-- Medal records, accepted or rejected by administrators.
CREATE TABLE medals (
  id           serial PRIMARY KEY,
  person_type  text NOT NULL CHECK (person_type IN ('athlete', 'coach', 'official')),
  person_id    integer NOT NULL,
  medal        text NOT NULL CHECK (medal IN ('gold', 'silver', 'bronze')),
  competition  text NOT NULL,
  event_id     integer REFERENCES events(id) ON DELETE SET NULL,
  year         integer NOT NULL CHECK (year BETWEEN 1950 AND 2100),
  notes        text,
  status       text NOT NULL DEFAULT 'requesting' CHECK (status IN ('requesting', 'accepted', 'rejected')),
  reviewed_by  integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at  timestamptz,
  created_by   integer REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX medals_person_idx ON medals(person_type, person_id);

-- Which athletes, coaches and officials take part in an event.
CREATE TABLE event_people (
  event_id     integer NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  person_type  text NOT NULL CHECK (person_type IN ('athlete', 'coach', 'official')),
  person_id    integer NOT NULL,
  added_by     integer REFERENCES users(id) ON DELETE SET NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, person_type, person_id)
);
CREATE INDEX event_people_person_idx ON event_people(person_type, person_id);

-- New permissions (officials module, document approval). Added here so existing roles can be granted them;
-- on a new database the seed creates the roles with these permissions.
INSERT INTO permissions(module, action)
  SELECT 'officials', a FROM unnest(ARRAY['view', 'create', 'edit', 'delete', 'approve', 'export']) a
  UNION ALL SELECT 'documents', 'approve'
ON CONFLICT (module, action) DO NOTHING;

INSERT INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p ON
    (r.key IN ('super_admin', 'system_admin') AND (p.module = 'officials' OR p.code = 'documents.approve'))
    OR (r.key = 'representative' AND p.code IN ('officials.view', 'officials.create', 'officials.edit', 'officials.export'))
    OR (r.key = 'inspector' AND p.code = 'officials.view')
ON CONFLICT DO NOTHING;
