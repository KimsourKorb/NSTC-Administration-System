-- Athletes now join the team of their level automatically (senior → ក្រុមកីឡាជម្រើសជាតិ, development → ក្រុមកីឡាថ្នាល)
-- for the open seasons: this year's and later ones, or the latest season when this year's has not been added yet.
-- Bring the athletes already registered onto those teams. Nobody is taken off a team they were added to by hand.
INSERT INTO programme_people(programme_id, person_type, person_id)
SELECT t.id, 'athlete', a.id
  FROM athletes a
  JOIN team_programmes t ON t.team = CASE a.level WHEN 'senior' THEN 'national' WHEN 'development' THEN 'development' END
 WHERE a.status <> 'archived'
   AND t.season >= LEAST(extract(year FROM current_date)::int, (SELECT max(season) FROM team_programmes))
ON CONFLICT DO NOTHING;
