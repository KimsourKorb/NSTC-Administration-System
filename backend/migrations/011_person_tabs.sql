-- Person page tabs of the original system: Biography, Passport, Media Pictures, License.

-- Biography / form details for inspectors and managers too (athletes and coaches have it since 009).
ALTER TABLE officials ADD COLUMN profile jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Passport: nationality on the passport. License: the certificate's school year and sport; it has no number of its own.
ALTER TABLE documents
  ALTER COLUMN doc_number DROP NOT NULL,
  ADD COLUMN nationality char(2) CHECK (nationality ~ '^[A-Z]{2}$'),
  ADD COLUMN sport_id integer REFERENCES sports(id) ON DELETE SET NULL,
  ADD COLUMN school_year date;
ALTER TABLE documents ADD CONSTRAINT documents_passport_number CHECK (doc_type <> 'passport' OR doc_number IS NOT NULL);

-- Media pictures: photos of a person (training, competitions, ceremonies). Kept in private storage with a small preview.
CREATE TABLE person_media (
  id           serial PRIMARY KEY,
  person_type  text NOT NULL CHECK (person_type IN ('athlete', 'coach', 'official')),
  person_id    integer NOT NULL,
  file_key     text NOT NULL,
  thumb_key    text NOT NULL,
  file_name    text NOT NULL,
  file_mime    text NOT NULL,
  file_size    integer NOT NULL,
  file_sha256  text NOT NULL,
  width        integer,
  height       integer,
  caption      text,
  uploaded_by  integer REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX person_media_person_idx ON person_media(person_type, person_id, created_at DESC);
