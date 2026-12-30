// Athletes join their team automatically, from their level: senior (ឈុតធំ) → ក្រុមកីឡាជម្រើសជាតិ (national),
// development (ថ្នាល) → ក្រុមកីឡាថ្នាល (development). This happens for the open seasons: this year's and any later
// season already added (or the latest one, when this year's has not been added yet). Past seasons stay as they were.
// People can still be added to or taken off a team by hand on their page.

export const LEVEL_TEAM = { senior: 'national', development: 'development' };

/** SQL for the open seasons (see above); $1 is the current year. */
export const OPEN_SEASONS = 'SELECT DISTINCT season FROM team_programmes WHERE season >= LEAST($1::int, (SELECT max(season) FROM team_programmes))';
const thisYear = () => new Date().getFullYear();

/**
 * Put an athlete on their level's team for each open season. When their level changed (`from`), they are first taken off
 * the old level's team of those seasons. Archived athletes are left alone.
 * Returns the teams joined and left, as [{ programme_id, team, season }].
 */
export async function joinLevelTeam(c, athlete, { from = null, userId = null } = {}) {
  const team = LEVEL_TEAM[athlete.level];
  if (!team || athlete.status === 'archived') return { joined: [], left: [] };
  let left = [];
  const oldTeam = LEVEL_TEAM[from];
  if (oldTeam && oldTeam !== team) {
    ({ rows: left } = await c.query(
      `DELETE FROM programme_people pp USING team_programmes t
        WHERE pp.programme_id = t.id AND pp.person_type = 'athlete' AND pp.person_id = $2 AND t.team = $3 AND t.season IN (${OPEN_SEASONS})
        RETURNING t.id AS programme_id, t.team, t.season`, [thisYear(), athlete.id, oldTeam]));
  }
  const { rows: joined } = await c.query(
    `WITH ins AS (
       INSERT INTO programme_people(programme_id, person_type, person_id, added_by)
       SELECT t.id, 'athlete', $2, $4 FROM team_programmes t WHERE t.team = $3 AND t.season IN (${OPEN_SEASONS})
       ON CONFLICT DO NOTHING RETURNING programme_id)
     SELECT t.id AS programme_id, t.team, t.season FROM ins JOIN team_programmes t ON t.id = ins.programme_id ORDER BY t.season`,
    [thisYear(), athlete.id, team, userId]);
  return { joined, left };
}

/** Whether a season is an open one (see above). */
export const isOpenSeason = async (c, season) => (await c.query(`SELECT 1 FROM (${OPEN_SEASONS}) s WHERE season = $2`, [thisYear(), season])).rowCount > 0;

/** A new season's teams: every athlete who is not archived joins their level's team, if the season is an open one. */
export async function fillSeasonTeams(c, season, userId = null) {
  if (!(await isOpenSeason(c, season))) return 0;
  const { rowCount } = await c.query(
    `INSERT INTO programme_people(programme_id, person_type, person_id, added_by)
     SELECT t.id, 'athlete', a.id, $2 FROM athletes a
       JOIN team_programmes t ON t.season = $1 AND t.team = CASE a.level WHEN 'senior' THEN 'national' WHEN 'development' THEN 'development' END
      WHERE a.status <> 'archived'
     ON CONFLICT DO NOTHING`, [season, userId]);
  return rowCount;
}
