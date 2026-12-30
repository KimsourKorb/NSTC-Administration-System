-- Create Person form of the original system: separate last / given names, nationality,
-- and the official roles President, Technical Officer (formerly Referee), Inspector and Manager.
ALTER TABLE officials DROP CONSTRAINT officials_role_check;
UPDATE officials SET role = 'technical_officer' WHERE role = 'referee';
ALTER TABLE officials ADD CONSTRAINT officials_role_check CHECK (role IN ('president', 'technical_officer', 'inspector', 'manager'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['athletes', 'coaches', 'officials'] LOOP
    EXECUTE format('ALTER TABLE %I
      ADD COLUMN last_name_km text, ADD COLUMN given_name_km text,
      ADD COLUMN last_name_en text, ADD COLUMN given_name_en text,
      ADD COLUMN nationality char(2) NOT NULL DEFAULT ''KH'' CHECK (nationality ~ ''^[A-Z]{2}$'')', t);
  END LOOP;
END $$;
