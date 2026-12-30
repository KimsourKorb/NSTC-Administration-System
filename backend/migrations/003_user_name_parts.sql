-- User form of the existing NSTC system: separate last and given names in Khmer and English, optional e-mail.
-- full_name_km / full_name_en stay as the display names ("<last> <given>") so lists, exports and audit keep working.
ALTER TABLE users
  ADD COLUMN last_name_km  text,
  ADD COLUMN given_name_km text,
  ADD COLUMN last_name_en  text,
  ADD COLUMN given_name_en text,
  ALTER COLUMN email DROP NOT NULL;
