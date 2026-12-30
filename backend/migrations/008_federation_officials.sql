-- Presidents and technical officers have their own registration form in the original system:
-- job title, place of birth, current job, address, statement, attachments and attendance experiences.
ALTER TABLE officials
  ADD COLUMN job_title text CHECK (job_title IN (
    'federation_president', 'vice_president', 'secretary_general',
    'international_referee', 'national_referee', 'judge', 'technical_delegate')),
  ADD COLUMN place_of_birth text,
  ADD COLUMN current_job text,
  ADD COLUMN address text,
  ADD COLUMN statement text,
  -- [{ title, organizer, location, start_date, end_date, notes }]
  ADD COLUMN course_experiences jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN competition_experiences jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE officials SET job_title = 'federation_president' WHERE role = 'president' AND job_title IS NULL;
UPDATE officials SET job_title = 'national_referee' WHERE role = 'technical_officer' AND job_title IS NULL;

-- Supporting files (certificates, letters…) kept in private storage.
CREATE TABLE official_attachments (
  id           serial PRIMARY KEY,
  official_id  integer NOT NULL REFERENCES officials(id) ON DELETE CASCADE,
  file_key     text NOT NULL,
  file_name    text NOT NULL,
  file_mime    text NOT NULL,
  file_size    integer NOT NULL,
  file_sha256  text NOT NULL,
  uploaded_by  integer REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX official_attachments_official_idx ON official_attachments(official_id);
