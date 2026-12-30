-- Submitted forms: each submission is for an event, which is a team of a season (ក្រុមកីឡាជម្រើសជាតិ (2026)), and keeps
-- the details as they were filled in for it. kind: 'new' (a blank form) or 'renew' (last season's details, a new event).
ALTER TABLE form_submissions
  ADD COLUMN programme_id integer REFERENCES team_programmes(id) ON DELETE RESTRICT,
  ADD COLUMN details jsonb,
  ADD COLUMN kind text NOT NULL DEFAULT 'new' CHECK (kind IN ('new', 'renew'));

-- Earlier submissions only had a year: they get the person's team of that year when there was exactly one.
UPDATE form_submissions s SET programme_id = m.programme_id
  FROM (SELECT pp.person_type, pp.person_id, t.season, min(t.id) AS programme_id
          FROM programme_people pp JOIN team_programmes t ON t.id = pp.programme_id
         GROUP BY 1, 2, 3 HAVING count(*) = 1) m
 WHERE m.person_type = s.person_type AND m.person_id = s.person_id AND m.season = s.year;

-- One submission per person and event (a coach may work with two teams in a year); the ones without an event stay one a year.
ALTER TABLE form_submissions DROP CONSTRAINT form_submissions_person_type_person_id_year_key;
CREATE UNIQUE INDEX form_submissions_event_key ON form_submissions(person_type, person_id, programme_id) WHERE programme_id IS NOT NULL;
CREATE UNIQUE INDEX form_submissions_year_key ON form_submissions(person_type, person_id, year) WHERE programme_id IS NULL;
