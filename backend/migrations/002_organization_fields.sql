-- Organization (department) fields from the existing NSTC system: logo, sport, group type, label.
-- Short name reuses `code`, which becomes optional; the English name becomes optional (the Khmer name stays required).
ALTER TABLE departments
  ADD COLUMN sport_id   integer REFERENCES sports(id) ON DELETE SET NULL,
  ADD COLUMN group_type text CHECK (group_type IN ('core', 'asian_olympic', 'paralympic', 'other')),
  ADD COLUMN org_label  text,
  ADD COLUMN logo_key   text,
  ALTER COLUMN code DROP NOT NULL,
  ALTER COLUMN name_en DROP NOT NULL;

CREATE INDEX departments_sport_idx ON departments(sport_id);
CREATE INDEX departments_group_type_idx ON departments(group_type);
