-- The last two tabs of the person page: Submitted Form and Test results (លទ្ធផលតេស្ត).

-- Submitted Form: each year the organization sends back the signed forms (scanned). One submission per person and year;
-- an administrator accepts or rejects it.
CREATE TABLE form_submissions (
  id                serial PRIMARY KEY,
  person_type       text NOT NULL CHECK (person_type IN ('athlete', 'coach', 'official')),
  person_id         integer NOT NULL,
  year              integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  status            text NOT NULL DEFAULT 'requesting' CHECK (status IN ('requesting', 'accepted', 'rejected')),
  rejection_reason  text,
  reviewed_by       integer REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at       timestamptz,
  created_by        integer REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (person_type, person_id, year)
);

-- The signed documents of a submission, one per kind:
--   record_athlete      សលាកបត្រឯកត្តជន កីឡាករ កីឡាការិនី       contract_athlete_1  កិច្ចសន្យារបស់កីឡាករ កីឡាការិនី ១
--   contract_athlete_2  កិច្ចសន្យារបស់កីឡាករ កីឡាការិនី ២       record_coach        សលាកបត្រឯកត្តជន គ្រូបង្វឹក គ្រូជំនួយ
--   personal_form       ទម្រង់ឯកត្តជន
CREATE TABLE form_submission_files (
  id             serial PRIMARY KEY,
  submission_id  integer NOT NULL REFERENCES form_submissions(id) ON DELETE CASCADE,
  slot           text NOT NULL CHECK (slot IN ('record_athlete', 'contract_athlete_1', 'contract_athlete_2', 'record_coach', 'personal_form')),
  file_key       text NOT NULL,
  file_name      text NOT NULL,
  file_mime      text NOT NULL,
  file_size      integer NOT NULL,
  file_sha256    text NOT NULL,
  uploaded_by    integer REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, slot)
);

-- Test results: a test (sport type, discipline, period, year) with its results at each phase.
CREATE TABLE person_tests (
  id             serial PRIMARY KEY,
  person_type    text NOT NULL CHECK (person_type IN ('athlete', 'coach', 'official')),
  person_id      integer NOT NULL,
  sport_type     text NOT NULL,
  discipline     text NOT NULL,
  sequence_type  text NOT NULL CHECK (sequence_type IN ('monthly', 'quarterly', 'semester', 'yearly', 'other')),
  year           integer NOT NULL CHECK (year BETWEEN 1990 AND 2100),
  phases         jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ date: 'YYYY-MM-DD', result: '...' }]
  created_by     integer REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX person_tests_person_idx ON person_tests(person_type, person_id, year DESC);
CREATE INDEX form_submissions_person_idx ON form_submissions(person_type, person_id, year DESC);
