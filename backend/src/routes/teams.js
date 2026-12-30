// Team programmes per season: ក្រុមកីឡាជម្រើសជាតិ, ក្រុមកីឡាថ្នាល, ក្រុមយុវជនពិការ and ក្រុមជម្រើសជាតិជនពិការ, each for a year.
//   GET  /team-programmes   every season's teams with how many people are registered (teams.manage)
//   POST /team-seasons      { season }: add the four teams of a new season (teams.manage); athletes join their level's team
// Athletes join the team of their level automatically (lib/teamAuto.js). Anyone can also be registered on their own page (POST /{athletes|coaches|officials}/:id/teams); the People list filters by them.
import { Router } from 'express';
import { pool, withTx } from '../db/pool.js';
import { ah, badRequest } from '../lib/errors.js';
import { parse, z } from '../lib/validate.js';
import { requirePerm } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { fillSeasonTeams } from '../lib/teamAuto.js';

export const TEAMS = ['national', 'development', 'youth_para', 'national_para'];
const ORDER = `array_position(ARRAY['${TEAMS.join("','")}'], t.team)`;
const router = Router();

router.get('/team-programmes', requirePerm('teams.manage'), ah(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT t.id, t.team, t.season, t.created_at, count(pp.person_id)::int AS people
       FROM team_programmes t LEFT JOIN programme_people pp ON pp.programme_id = t.id
      GROUP BY t.id ORDER BY t.season DESC, ${ORDER}`);
  res.json(rows);
}));

router.post('/team-seasons', requirePerm('teams.manage'), ah(async (req, res) => {
  const { season } = parse(z.object({ season: z.coerce.number().int().min(2000, 'From 2000').max(2100, 'Up to 2100') }), req.body);
  const created = await withTx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO team_programmes(team, season, created_by) SELECT unnest($1::text[]), $2, $3
       ON CONFLICT (team, season) DO NOTHING RETURNING id`, [TEAMS, season, req.user.id]);
    if (!rows.length) throw badRequest(`The ${season} season already exists`, { fields: { season: 'Already exists' } });
    // The season's list settings: no deadline yet, the development team's age range carried over from the latest season.
    await c.query(`INSERT INTO list_seasons(season, dev_min_age, dev_max_age, updated_by)
      VALUES ($1,
        CASE WHEN EXISTS (SELECT 1 FROM list_seasons) THEN (SELECT dev_min_age FROM list_seasons ORDER BY season DESC LIMIT 1) ELSE 12 END,
        CASE WHEN EXISTS (SELECT 1 FROM list_seasons) THEN (SELECT dev_max_age FROM list_seasons ORDER BY season DESC LIMIT 1) ELSE 17 END, $2)
      ON CONFLICT (season) DO NOTHING`, [season, req.user.id]);
    // Athletes join their level's team of the new season (senior → national, development → development).
    const athletes = await fillSeasonTeams(c, season, req.user.id);
    await audit({ req, action: 'teams.season_add', module: 'teams', details: { season, teams: rows.length, athletes_added: athletes } }, c);
    return { created: rows.length, athletes };
  });
  res.status(201).json({ season, created: created.created, athletes_added: created.athletes });
}));

export default router;
