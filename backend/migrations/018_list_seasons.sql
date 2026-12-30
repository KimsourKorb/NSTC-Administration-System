-- Official lists by season: the deadline and the development team's age range of each season, deadline extensions
-- for one organization, the signed and stamped list each organization uploads per team, each person's bank book
-- scan (to check the ACLEDA account number), and the deadline reminders already sent.
CREATE TABLE list_seasons (
  season       smallint PRIMARY KEY CHECK (season BETWEEN 2000 AND 2100),
  deadline     date,                                   -- last day to fill in and upload (Phnom Penh time)
  dev_min_age  smallint CHECK (dev_min_age BETWEEN 3 AND 80),
  dev_max_age  smallint CHECK (dev_max_age BETWEEN 3 AND 80),
  updated_by   integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (dev_min_age IS NULL OR dev_max_age IS NULL OR dev_min_age <= dev_max_age)
);
-- Provisional age range of the development team (ក្រុមកីឡាថ្នាល), counted on 1 January of the season, until the
-- official rule is known: administrators change it on the Official lists page.
INSERT INTO list_seasons(season, dev_min_age, dev_max_age) SELECT DISTINCT season, 12, 17 FROM team_programmes ON CONFLICT DO NOTHING;

CREATE TABLE list_extensions (
  season        smallint NOT NULL REFERENCES list_seasons(season) ON DELETE CASCADE,
  department_id integer NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  deadline      date NOT NULL,
  updated_by    integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, department_id)
);

CREATE TABLE list_submissions (
  id            serial PRIMARY KEY,
  programme_id  integer NOT NULL REFERENCES team_programmes(id) ON DELETE RESTRICT,
  department_id integer NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  file_key      text NOT NULL,
  file_name     text,
  file_mime     text,
  file_size     integer,
  file_sha256   text,
  status        text NOT NULL DEFAULT 'requesting' CHECK (status IN ('requesting', 'verified', 'returned')),
  reason        text,
  is_current    boolean NOT NULL DEFAULT true,          -- a new upload keeps the earlier ones as history
  uploaded_by   integer REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  reviewed_by   integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at   timestamptz
);
CREATE UNIQUE INDEX list_submissions_current ON list_submissions(programme_id, department_id) WHERE is_current;

CREATE TABLE bank_proofs (
  id            serial PRIMARY KEY,
  person_type   text NOT NULL CHECK (person_type IN ('athlete', 'coach')),
  person_id     integer NOT NULL,
  file_key      text NOT NULL,
  file_name     text,
  file_mime     text,
  file_size     integer,
  file_sha256   text,
  status        text NOT NULL DEFAULT 'requesting' CHECK (status IN ('requesting', 'verified', 'rejected')),
  reason        text,
  uploaded_by   integer REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  reviewed_by   integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at   timestamptz,
  UNIQUE (person_type, person_id)
);

CREATE TABLE list_reminders (
  season        smallint NOT NULL,
  department_id integer NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('7d', '1d')),
  sent_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, department_id, kind)
);
