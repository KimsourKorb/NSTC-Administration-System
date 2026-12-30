-- Check-in with the QR code on the back of the ID card: training attendance, cafeteria meals and dormitory check-in.

-- Each person's current code. The QR holds the code itself; only its SHA-256 is searched, and the code is kept
-- encrypted so a lost-and-reprinted card can carry the same code. Replacing a code ends the old one (revoked_at).
CREATE TABLE access_codes (
  id           serial PRIMARY KEY,
  person_type  text NOT NULL CHECK (person_type IN ('athlete', 'coach', 'official')),
  person_id    integer NOT NULL,
  code_hash    text NOT NULL UNIQUE,
  code_enc     text NOT NULL,
  created_by   integer REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  revoked_by   integer REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX access_codes_current_idx ON access_codes(person_type, person_id) WHERE revoked_at IS NULL;

-- Every accepted scan. scan_date is the day in the Centre's time zone, so a meal is served once per person per day.
CREATE TABLE scans (
  id             bigserial PRIMARY KEY,
  person_type    text NOT NULL CHECK (person_type IN ('athlete', 'coach', 'official')),
  person_id      integer NOT NULL,
  department_id  integer REFERENCES departments(id) ON DELETE SET NULL,
  point          text NOT NULL CHECK (point IN ('training', 'meal', 'dormitory')),
  meal           text CHECK (meal IN ('breakfast', 'lunch', 'dinner')),
  scan_date      date NOT NULL,
  scanned_at     timestamptz NOT NULL DEFAULT now(),
  scanned_by     integer REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((point = 'meal') = (meal IS NOT NULL))
);
CREATE UNIQUE INDEX scans_one_meal_idx ON scans(person_type, person_id, scan_date, meal) WHERE point = 'meal';
CREATE INDEX scans_date_idx ON scans(scan_date, point);
CREATE INDEX scans_person_idx ON scans(person_type, person_id, scan_date);
CREATE INDEX scans_at_idx ON scans(scanned_at);

-- Inspectors and managers (observers) get ID cards too.
ALTER TABLE cards DROP CONSTRAINT cards_person_type_check;
ALTER TABLE cards ADD CONSTRAINT cards_person_type_check CHECK (person_type IN ('athlete', 'coach', 'official'));

-- checkin.create: scan cards; checkin.view: attendance and meal reports. Existing roles get them here
-- (the seed only fills roles it creates, such as the new Check-in staff role).
INSERT INTO permissions(module, action) VALUES ('checkin', 'create'), ('checkin', 'view') ON CONFLICT (module, action) DO NOTHING;
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.module = 'checkin'
 WHERE r.key IN ('super_admin', 'system_admin', 'representative')
    OR (r.key = 'inspector' AND p.action = 'view')
ON CONFLICT DO NOTHING;
