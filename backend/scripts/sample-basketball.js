// DEVELOPMENT / TRAINING ONLY: a made-up basketball federation whose people have every part of their record filled in.
// Creates "សហព័ន្ធកីឡាបាល់បោះ (សាកល្បង)" (code BB-TEST) with 3 coaches and 17 players, registered to ក្រុមកីឡាថ្នាល (2026)
// and ក្រុមកីឡាជម្រើសជាតិ (2026). For each person: photo, general details, biography, the contract and individual record
// details, passport and licence (with scans, verified), media pictures, medals (accepted), the 2026 signed forms
// (accepted), test results, and the official list details with a verified bank book. Also an Organization
// Representative account. Everything is invented (pictures and scans say TEST DATA). Refuses to run in production.
//
//   npm run sample:basketball               add it (refuses if it is already there)
//   npm run sample:basketball -- --reset    remove the earlier copy first, then add it again
//   npm run sample:basketball -- --remove   only remove it (the made-up federation BB-TEST and everything it created)
//   npm run sample:basketball -- --org=CODE fill in an EXISTING organization's players and coaches instead (CODE = its
//                                           short name): only empty details are filled, what is entered is kept
import PDFDocument from 'pdfkit';
import sharp from 'sharp';

if (process.env.NODE_ENV === 'production') { console.error('Refusing to load sample data in production.'); process.exit(1); }
const { pool, withTx } = await import('../src/db/pool.js');
const { migrate } = await import('../src/db/migrate.js');
const { seed } = await import('../src/db/seed.js');
const { profileSchema, sealProfile, shiftOf, studyTime } = await import('../src/lib/profile.js');
const { detailsOf } = await import('../src/lib/submissionForm.js');
const { setPassword } = await import('../src/lib/password.js');
const { saveFile, removeFile } = await import('../src/lib/storage.js');
const { deletePersonRecords } = await import('../src/routes/personRecords.js');

const CODE = 'BB-TEST';
const REP = { username: 'basketball.rep', password: 'Hoop-Test#2026', email: 'basketball.rep@example.invalid' };
const PP = 'ភ្នំពេញ';

await migrate({ log: () => {} });
await seed({ log: () => {} });

/** Removes the earlier copy: its people with everything attached to them, its account, and itself. */
async function reset() {
  const { rows: [d] } = await pool.query('SELECT id FROM departments WHERE code = $1', [CODE]);
  if (!d) return;
  const files = await withTx(async (c) => {
    const keys = [];
    for (const [kind, table] of [['athlete', 'athletes'], ['coach', 'coaches']]) {
      const { rows } = await c.query(`SELECT id, photo_key FROM ${table} WHERE department_id = $1`, [d.id]);
      for (const p of rows) {
        keys.push(p.photo_key);
        await c.query('DELETE FROM programme_people WHERE person_type = $1 AND person_id = $2', [kind, p.id]);
        await c.query('DELETE FROM medals WHERE person_type = $1 AND person_id = $2', [kind, p.id]);
        await c.query('DELETE FROM event_people WHERE person_type = $1 AND person_id = $2', [kind, p.id]);
        keys.push(...(await c.query('DELETE FROM bank_proofs WHERE person_type = $1 AND person_id = $2 RETURNING file_key', [kind, p.id])).rows.map((r) => r.file_key));
        keys.push(...(await c.query('DELETE FROM documents WHERE holder_type = $1 AND holder_id = $2 RETURNING file_key', [kind, p.id])).rows.map((r) => r.file_key));
        keys.push(...(await c.query('DELETE FROM person_media WHERE person_type = $1 AND person_id = $2 RETURNING file_key, thumb_key', [kind, p.id])).rows.flatMap((r) => [r.file_key, r.thumb_key]));
        keys.push(...await deletePersonRecords(c, kind, p.id));
      }
      if (table === 'coaches') await c.query('UPDATE athletes SET coach_id = NULL WHERE coach_id = ANY($1)', [rows.map((r) => r.id)]);
      await c.query(`DELETE FROM ${table} WHERE department_id = $1`, [d.id]);
    }
    keys.push(...(await c.query('DELETE FROM list_submissions WHERE department_id = $1 RETURNING file_key', [d.id])).rows.map((r) => r.file_key));
    await c.query('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE username = $1)', [REP.username]);
    await c.query(`UPDATE users SET status = 'inactive', department_id = NULL, username = username || '-removed-' || id,
                   email = 'removed-' || id || '@example.invalid' WHERE username = $1`, [REP.username]);
    await c.query('DELETE FROM departments WHERE id = $1', [d.id]);
    return keys.filter(Boolean);
  });
  await Promise.all(files.map((k) => removeFile(k).catch(() => {})));
  console.log('Earlier sample basketball federation removed.');
}


/* ---------------------------------------------------------------- invented pictures and scans */

const esc = (t) => String(t).replace(/[<&>]/g, (ch) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' })[ch]);
/** An ID-style portrait (3:4): a silhouette on a light background, the initials, and TEST DATA. */
const portrait = (initials, female, i) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800">
  <rect width="600" height="800" fill="${['#dfe9f5', '#e8f1e4', '#f5ebe0', '#ece4f4'][i % 4]}"/>
  <circle cx="300" cy="300" r="135" fill="${female ? '#8c5a7a' : '#4b6584'}"/>
  <path d="M90 800 C110 560 490 560 510 800 Z" fill="${female ? '#8c5a7a' : '#4b6584'}"/>
  <text x="300" y="330" font-family="sans-serif" font-size="96" font-weight="bold" text-anchor="middle" fill="#fff">${esc(initials)}</text>
  <text x="300" y="770" font-family="sans-serif" font-size="30" text-anchor="middle" fill="#ffffff" opacity="0.85">TEST DATA</text></svg>`)).jpeg({ quality: 88 }).toBuffer();
/** A training picture: a court and a caption. */
const courtPicture = (caption, i) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800">
  <rect width="1200" height="800" fill="${['#c8874a', '#b97a41', '#cf9257'][i % 3]}"/>
  <rect x="60" y="60" width="1080" height="680" fill="none" stroke="#fff" stroke-width="8"/>
  <line x1="600" y1="60" x2="600" y2="740" stroke="#fff" stroke-width="8"/><circle cx="600" cy="400" r="110" fill="none" stroke="#fff" stroke-width="8"/>
  <path d="M60 180 A230 230 0 0 1 60 620" fill="none" stroke="#fff" stroke-width="8"/><path d="M1140 180 A230 230 0 0 0 1140 620" fill="none" stroke="#fff" stroke-width="8"/>
  <rect x="0" y="690" width="1200" height="110" fill="#000" opacity="0.45"/>
  <text x="600" y="760" font-family="sans-serif" font-size="44" text-anchor="middle" fill="#fff">${esc(caption)} · TEST DATA</text></svg>`)).jpeg({ quality: 85 }).toBuffer();
/** A one-page scan (A5 PDF) clearly marked as test data. */
const scan = (title, lines) => new Promise((resolve) => {
  const doc = new PDFDocument({ size: 'A5', margin: 40 });
  const chunks = []; doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.fontSize(16).text(`${title} (TEST DATA)`, { align: 'center' }).moveDown();
  doc.fontSize(12); for (const l of lines) doc.text(l);
  doc.moveDown().fillColor('#b00').text('Invented for testing the NSTC system. Not a real document.');
  doc.end();
});

/* ---------------------------------------------------------------- the people */

const POS = { PG: 'Point guard (PG)', SG: 'Shooting guard (SG)', SF: 'Small forward (SF)', PF: 'Power forward (PF)', C: 'Center (C)' };
// Players: [Khmer family, given, English family, given, gender, date of birth, position, height, details]
const DEVELOPMENT = [
  ['សុខ', 'វិសាល', 'Sok', 'Visal', 'male', '2009-02-14', 'PG', 178, { school: ['វិទ្យាល័យព្រះស៊ីសុវត្ថិ', PP, '12', 'A', 'ព្រឹក', 'public'] }],
  ['ចាន់', 'ដារ៉ា', 'Chan', 'Dara', 'male', '2010-06-03', 'SG', 181, { school: ['វិទ្យាល័យបាក់ទូក', PP, '11', 'B', 'ល្ងាច', 'public'] }],
  ['ហេង', 'រតនា', 'Heng', 'Rathana', 'male', '2010-11-21', 'SF', 186, { school: ['East West International School', PP, '10', 'A', 'ព្រឹក.ល្ងាច', 'private'] }],
  ['លី', 'ពិសិដ្ឋ', 'Ly', 'Piseth', 'male', '2011-01-09', 'PF', 190, { school: ['វិទ្យាល័យសន្ធរម៉ុក', PP, '9', 'C', 'ព្រឹក', 'public'] }],
  ['គឹម', 'សុវណ្ណារិទ្ធ', 'Kim', 'Sovannarith', 'male', '2011-08-30', 'C', 195, { school: ['សាលាអន្តរជាតិ Northbridge', PP, '9', 'A', 'ព្រឹក.ល្ងាច', 'private'] }],
  ['ពៅ', 'ស្រីពៅ', 'Pov', 'Sreypov', 'female', '2010-04-17', 'PG', 165, { school: ['វិទ្យាល័យឥន្ទ្រទេវី', PP, '11', 'A', 'ល្ងាច', 'public'] }],
  ['ម៉ៅ', 'ពិសី', 'Mao', 'Pisey', 'female', '2011-12-02', 'SG', 168, { school: ['វិទ្យាល័យជាស៊ីម សន្តិភាព', 'កណ្ដាល', '9', 'B', 'ព្រឹក', 'public'] }],
  ['ស៊ុន', 'សុភា', 'Sun', 'Sophea', 'female', '2012-05-25', 'SF', 170, { school: ['អនុវិទ្យាល័យទួលស្វាយព្រៃ', PP, '8', 'A', 'ព្រឹក', 'public'] }],
  ['ឈឹម', 'ធីតា', 'Chhim', 'Thida', 'female', '2012-09-14', 'PF', 174, { school: ['សាលាអន្តរជាតិ ISPP', PP, '8', 'B', 'ព្រឹក.ល្ងាច', 'private'] }],
  ['សេង', 'ម៉ាលីស', 'Seng', 'Malis', 'female', '2013-03-08', 'C', 178, { school: ['វិទ្យាល័យហ៊ុនសែនតាខ្មៅ', 'កណ្ដាល', '7', 'C', 'ល្ងាច', 'public'] }],
  ['ណុប', 'សុខា', 'Nop', 'Sokha', 'male', '2009-04-10', 'SG', 183, { university: ['សាកលវិទ្យាល័យភូមិន្ទភ្នំពេញ', 'អប់រំកាយ និងកីឡា', '1', '28', 'ព្រឹក', 'public'] }],
  ['ទេព', 'វណ្ណៈ', 'Tep', 'Vanna', 'male', '2012-07-19', 'SF', 176, { school: ['វិទ្យាល័យព្រះយុគន្ធរ', PP, '8', 'D', 'ព្រឹក', 'public'] }],
];
const NATIONAL = [
  ['ស៊ាង', 'វិចិត្រ', 'Seang', 'Vichet', 'male', '1998-03-12', 'PG', 182, { rank: 'ជើងឯក', sea: 'មេដាយសំរិទ្ធ (3x3)', record: 'ពិន្ទុ ៤១ ក្នុងមួយប្រកួត (ជើងឯកថ្នាក់ជាតិ ២០២៥)',
    work: ['ពលបាល', 'ការិយាល័យកីឡា', 'នាយកដ្ឋានអប់រំកាយ', 'អគ្គនាយកដ្ឋាននយោបាយ', 'ក្រសួងការពារជាតិ'], married: true }],
  ['អ៊ុំ', 'សុធារ៉ា', 'Um', 'Sothara', 'male', '2000-10-01', 'C', 201, { rank: 'ជើងឯក', sea: 'មេដាយសំរិទ្ធ (3x3)', university: ['សាកលវិទ្យាល័យន័រតុន', 'គ្រប់គ្រងពាណិជ្ជកម្ម', '4', '15', 'ល្ងាច', 'private'] }],
  ['ខៀវ', 'បូរ៉ា', 'Khiev', 'Bora', 'male', '2002-01-28', 'SF', 192, { rank: 'អនុជើងឯក', university: ['វិទ្យាស្ថានជាតិអប់រំកាយ និងកីឡា', 'គរុកោសល្យកីឡា', '3', '12', 'ព្រឹក', 'public'] }],
  ['សុខ', 'ស្រីនាង', 'Sok', 'Sreyneang', 'female', '1999-06-06', 'SG', 170, { rank: 'ជើងឯក', sea: 'មេដាយប្រាក់ (3x3)',
    work: ['មន្ត្រី', 'ការិយាល័យរដ្ឋបាល', 'នាយកដ្ឋានកីឡា', 'អគ្គនាយកដ្ឋានកីឡា', 'ក្រសួងអប់រំ យុវជន និងកីឡា'], contract: true }],
  ['ឡុង', 'ច័ន្ទធីតា', 'Long', 'Chanthida', 'female', '2003-11-11', 'PF', 178, { rank: 'អនុជើងឯក', occupation: 'private' }],
];
// Coaches: [Khmer family, given, English family, given, gender, date of birth, nationality, assistant, teams, details]
const COACHES = [
  ['ឈឹម', 'សុភាព', 'Chhim', 'Sopheap', 'male', '1982-05-20', 'KH', false, ['national', 'development'], { role: 'គ្រូបង្វឹកក្បាល', height: 180,
    work: ['មន្ត្រី', 'ការិយាល័យបច្ចេកទេសកីឡា', 'នាយកដ្ឋានកីឡា', 'អគ្គនាយកដ្ឋានកីឡា', 'ក្រសួងអប់រំ យុវជន និងកីឡា'], married: true, certificate: 'FIBA Coach Level 2' }],
  ['សុខ', 'ចាន់ធីតា', 'Sok', 'Chanthida', 'female', '1994-08-15', 'KH', true, ['development'], { role: 'គ្រូជំនួយ', height: 168,
    university: ['សាកលវិទ្យាល័យភូមិន្ទភ្នំពេញ', 'អនុបណ្ឌិតគ្រប់គ្រងកីឡា', '2', '9', 'សៅរ៍-អាទិត្យ', 'public'], certificate: 'FIBA Coach Level 1' }],
  ['ចនសុន', 'ម៉ាយឃើល', 'Johnson', 'Michael', 'male', '1978-02-03', 'US', false, ['national'], { role: 'គ្រូបង្វឹកបច្ចេកទេស', height: 191,
    occupation: 'none', married: true, certificate: 'NCAA Division I Coaching Licence', foreign: { passport_no: 'A12345678', passport_expiry: '2030-03-31', engagement: 'agreement' } }],
];

const FATHERS = [['សុខ ចាន់', 'កសិករ'], ['ហេង សំអាត', 'អាជីវករ'], ['លី បូរ៉ា', 'គ្រូបង្រៀន'], ['គឹម សេង', 'មន្ត្រីរាជការ'], ['ពៅ ណារិន', 'កម្មករ'], ['ម៉ៅ សុផល', 'អ្នកបើកបរ']];
const MOTHERS = [['ចាន់ ស្រីមុំ', 'មេផ្ទះ'], ['ស៊ុន ធារី', 'អាជីវករ'], ['ឈឹម សុគន្ធា', 'គ្រូបង្រៀន'], ['សេង ចន្ថា', 'កសិករ'], ['ឡុង សុភាព', 'គិលានុបដ្ឋាយិកា'], ['ខៀវ ម៉ាលី', 'ជាងកាត់ដេរ']];
const PLACES = [['ទួលស្វាយព្រៃ ១', 'បឹងកេងកង', 'ចំការមន', PP], ['ភូមិ ៣', 'ទឹកល្អក់ ១', 'ទួលគោក', PP], ['ភូមិព្រែកតាកូវ', 'ព្រែកតាកូវ', 'តាខ្មៅ', 'កណ្ដាល'],
  ['ភូមិកំពង់ចាម', 'កំពង់ចាម', 'កំពង់ចាម', 'កំពង់ចាម'], ['ភូមិវាលវង់', 'វាលវង់', 'ក្រុងសៀមរាប', 'សៀមរាប'], ['ភូមិស្ទឹងមានជ័យ', 'ស្ទឹងមានជ័យ', 'មានជ័យ', PP]];
const CLUBS = ['ក្លឹបបាល់បោះ Phnom Penh Kings', 'ក្លឹបបាល់បោះ Rattanak', 'ក្លឹបបាល់បោះ Spirit', 'ក្លឹបបាល់បោះ Angkor Warriors'];
const BLOOD = ['A', 'B', 'AB', 'O'];
const SIZES = (h) => (h >= 195 ? ['XXL', '47', '36'] : h >= 188 ? ['XL', '46', '34'] : h >= 178 ? ['L', '44', '32'] : h >= 170 ? ['M', '41', '30'] : ['S', '39', '28']);

let seq = 0;
const fakeId = () => String(100100100 + (seq += 7919)).slice(0, 9);
const fakePhone = (i) => `0${[12, 15, 17, 69, 70, 77, 85, 89, 92, 96, 97, 99][i % 12]} ${String(300 + i * 37).slice(0, 3)} ${String(100 + i * 53).slice(-3)}`;
const fakeAccount = (i) => `0001-${String(10000 + i * 1373).slice(-5)}-${String(100 + i * 91).slice(-3)}`;
const place = (i, house) => { const [village, commune, district, province] = PLACES[i % PLACES.length]; return { house: String(house), street: String(100 + i * 7), village, commune, district, province }; };
const slug = (fe, ge) => `${fe}.${ge}`.toLowerCase().replace(/[^a-z.]/g, '');

/** Everything on the person's page that lives in the profile: biography, contract and record details, list details. */
function profileFields(p, i) {
  const athlete = p.kind === 'athlete';
  const x = p.x; const height = x.height ?? p.height;
  const [shirt, shoe, pants] = SIZES(height);
  const born = Number(p.dob.slice(0, 4));
  /** @type {Record<string, any>} */
  const f = {
    // Biography
    birth_city: PLACES[i % PLACES.length][3], residence: PLACES[(i + 2) % PLACES.length][3], citizenship: p.nationality === 'KH' ? 'ខ្មែរ' : 'អាមេរិកាំង',
    foreign_languages: p.nationality === 'KH' ? 'អង់គ្លេស (មធ្យម)' : 'អង់គ្លេស (ភាសាកំណើត), ខ្មែរ (ខ្សោយ)',
    higher_education: x.university ? `${x.university[1]}, ${x.university[0]}` : athlete && born < 2005 ? 'បរិញ្ញាបត្រ (កំពុងសិក្សា)' : null,
    current_job: athlete ? (x.work ? x.work[0] : x.university ? 'និស្សិត' : x.school ? 'សិស្ស' : 'កីឡាករ') : x.role,
    national_league: athlete ? CLUBS[i % CLUBS.length] : null,
    facebook: `www.facebook.com/${slug(p.fe, p.ge)}.test`, telegram: `@${slug(p.fe, p.ge).replace('.', '_')}_test`,
    spouse_children: x.married ? 'មានប្រពន្ធ ១ និងកូន ២' : null,
    // Contract
    ethnicity: p.nationality === 'KH' ? 'ខ្មែរ' : 'អាមេរិកាំង', email: athlete ? `${slug(p.fe, p.ge)}@example.invalid` : undefined,
    father_name: athlete ? FATHERS[i % FATHERS.length][0] : undefined, father_job: athlete ? FATHERS[i % FATHERS.length][1] : undefined,
    mother_name: athlete ? MOTHERS[i % MOTHERS.length][0] : undefined, mother_job: athlete ? MOTHERS[i % MOTHERS.length][1] : undefined,
    birth_place: p.nationality === 'KH' ? place(i, 10 + i) : undefined, address: place(i + 3, 20 + i * 3),
    // Individual record
    blood_group: BLOOD[i % 4], height_cm: height, weight_kg: Math.round(height * (p.gender === 'female' ? 0.36 : 0.42)),
    shoe_size: shoe, shirt_size: shirt, pants_size: pants, discipline: athlete ? POS[p.position] : x.role,
    best_result: athlete ? { result: p.team === 'national' ? 'ពិន្ទុជាមធ្យម ១៨ ក្នុងមួយប្រកួត' : 'ពិន្ទុជាមធ្យម ១២ ក្នុងមួយប្រកួត', discipline: POS[p.position],
      competition: p.team === 'national' ? 'ជើងឯកថ្នាក់ជាតិ ២០២៥' : 'ការប្រកួតកីឡាសិស្ស ២០២៥', venue: 'ពហុកីឡដ្ឋានជាតិ' } : undefined,
    started_year: athlete ? Math.min(2024, born + 9) : born + 25, club: CLUBS[(i + 1) % CLUBS.length],
    national_team_year: p.team === 'national' ? Math.max(2018, born + 18) : null,
    has_certificates: athlete ? undefined : 'yes', certificates: athlete ? undefined : [{ name: x.certificate, year: 2019 + (i % 4), issuer: 'FIBA Asia' }],
    education_level: x.university ? 'បរិញ្ញាបត្រ' : x.school ? `ថ្នាក់ទី ${x.school[2]}` : 'បរិញ្ញាបត្រ', foreign_language: 'អង់គ្លេស', language_level: p.nationality === 'KH' ? 'fair' : 'excellent',
    marital_status: x.married ? 'married' : 'single',
    id_card_no: p.nationality === 'KH' ? p.idNo : undefined, id_card_expiry: p.nationality === 'KH' ? '2031-12-31' : undefined,
    passport_no: p.passportNo, passport_expiry: p.passportExpiry,
    national_championship: { year: 2025, discipline: athlete ? POS[p.position] : x.role, venue: 'ពហុកីឡដ្ឋានជាតិ', rank: x.rank || (p.team === 'national' ? 'ជើងឯក' : 'លេខ ៣') },
    sea_participated: x.sea || !athlete ? 'yes' : 'no', sea_games: x.sea ? [{ edition: '32', year: 2023, country: 'កម្ពុជា', result: x.sea }] : !athlete ? [{ edition: '32', year: 2023, country: 'កម្ពុជា', result: 'គ្រូបង្វឹកក្រុមជម្រើសជាតិ' }] : undefined,
    intl_participated: p.team === 'national' ? 'yes' : 'no',
    international: p.team === 'national' ? [{ competition: 'FIBA 3x3 Asia Cup', year: 2025, country: 'សិង្ហបុរី', result: 'វគ្គ ១/៤' }] : undefined,
    // Official lists
    record: x.record, bank_account: p.bankAccount, ...(x.foreign ? { engagement: x.foreign.engagement } : {}),
  };
  if (x.school) { const [name, province, grade, class_name, shift, sector] = x.school; Object.assign(f, { occupation: 'student', school: { name, province, grade, class_name, shift: shiftOf(shift), academic_year: '2025-2026', sector } }); }
  if (x.university) { const [name, major, year, generation, shift, sector] = x.university; Object.assign(f, { occupation: 'university', university: { name, major, year, generation, ...studyTime(shift), academic_year: '2025-2026', sector, province: PP } }); }
  if (x.work) { const [position, office, department, general_department, ministry] = x.work; Object.assign(f, { occupation: x.contract ? 'contract_officer' : 'civil_servant', work: { position, office, department, general_department, ministry, province: PP } }); }
  if (x.occupation) f.occupation = x.occupation;
  return f;
}


/**
 * Passport and licence (with scans, verified), media pictures, medals (accepted), the 2026 signed forms (accepted),
 * test results (players) and a verified bank book. With onlyMissing, each one is skipped when the person already has it.
 */
async function addExtras(c, { admin, sport, store }, p, id, i, onlyMissing) {
  const athlete = p.kind === 'athlete';
  const name = `${p.fe.toUpperCase()} ${p.ge.toUpperCase()}`;
  const has = async (sql) => onlyMissing && (await c.query(sql, [p.kind, id])).rowCount > 0;
  // Licence numbers are unique in the whole system: made from the person's own record number.
  const licNo = `${p.licPrefix || 'BBT'}-LIC-2026-${athlete ? 'A' : 'C'}${id}`;

    if (!(await has("SELECT 1 FROM documents WHERE holder_type = $1 AND holder_id = $2 AND doc_type = 'passport'"))) {
    const passport = await store('documents', await scan('Passport', [`Name: ${name}`, `Number: ${p.passportNo}`, `Nationality: ${p.nationality}`, `Valid until: ${p.passportExpiry}`]), `passport-${p.fe}-${p.ge}.pdf`, ['pdf']);
    await c.query(`INSERT INTO documents(holder_type, holder_id, doc_type, doc_number, issuing_authority, issue_date, expiry_date, file_key, file_name, file_mime, file_size, file_sha256,
        nationality, verification, verified_by, verified_at, created_by) VALUES ($1,$2,'passport',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'verified',$13,now(),$13)`,
    [p.kind, id, p.passportNo, p.nationality === 'KH' ? 'ក្រសួងមហាផ្ទៃ' : 'U.S. Department of State', `20${19 + (i % 4)}-0${1 + (i % 9)}-15`, p.passportExpiry,
      passport.key, passport.name, passport.mime, passport.size, passport.sha256, p.nationality, admin]);

    }
    if (!(await has("SELECT 1 FROM documents WHERE holder_type = $1 AND holder_id = $2 AND doc_type = 'license'"))) {
    const licence = await store('documents', await scan('Licence', [`Name: ${name}`, 'Sport: Basketball', `Licence: ${licNo}`]), `licence-${p.fe}-${p.ge}.pdf`, ['pdf']);
    await c.query(`INSERT INTO documents(holder_type, holder_id, doc_type, doc_number, issuing_authority, issue_date, expiry_date, file_key, file_name, file_mime, file_size, file_sha256,
        sport_id, school_year, verification, verified_by, verified_at, created_by) VALUES ($1,$2,'license',$3,'សហព័ន្ធកីឡាបាល់បោះកម្ពុជា','2025-09-01','2026-08-31',$4,$5,$6,$7,$8,$9,'2025-09-01','verified',$10,now(),$10)`,
    [p.kind, id, licNo, licence.key, licence.name, licence.mime, licence.size, licence.sha256, sport, admin]);

    }
    if (!(await has("SELECT 1 FROM person_media WHERE person_type = $1 AND person_id = $2"))) {
    // Two media pictures each.
    for (const [k, caption] of [[0, 'Training session'], [1, athlete ? 'National championship 2025' : 'Coaching clinic 2025']].entries()) {
      const full = await courtPicture(`${p.fe} ${p.ge} – ${caption[1]}`, i + k);
      const file = await store('media', full, `media-${p.fe}-${p.ge}-${k + 1}.jpg`, ['jpg']);
      const thumb = await store('media', await sharp(full).resize(480).jpeg({ quality: 82 }).toBuffer(), 'thumb.jpg', ['jpg']);
      await c.query(`INSERT INTO person_media(person_type, person_id, file_key, thumb_key, file_name, file_mime, file_size, file_sha256, width, height, caption, uploaded_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1200,800,$9,$10)`, [p.kind, id, file.key, thumb.key, file.name, file.mime, file.size, file.sha256,
        k === 0 ? 'ការហ្វឹកហាត់ប្រចាំថ្ងៃ' : athlete ? 'ការប្រកួតជើងឯកថ្នាក់ជាតិ ២០២៥' : 'វគ្គបណ្ដុះបណ្ដាលគ្រូបង្វឹក ២០២៥', admin]);
    }

    }
    if (!(await has("SELECT 1 FROM medals WHERE person_type = $1 AND person_id = $2"))) {
    // Medals, accepted.
    const medals = athlete ? (p.team === 'national' ? [['gold', 'ជើងឯកថ្នាក់ជាតិ', 2025], ['bronze', 'ស៊ីហ្គេមលើកទី៣២ (3x3)', 2023]] : [['silver', 'ការប្រកួតកីឡាសិស្សថ្នាក់ជាតិ', 2025]])
      : [['gold', 'ជើងឯកថ្នាក់ជាតិ (គ្រូបង្វឹក)', 2025]];
    for (const [medal, competition, year] of medals) {
      await c.query(`INSERT INTO medals(person_type, person_id, medal, competition, year, notes, status, reviewed_by, reviewed_at, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,'accepted',$7,now(),$7)`, [p.kind, id, medal, competition, year, 'ក្រុម', admin]);
    }

    }
    if (!(await has("SELECT 1 FROM form_submissions WHERE person_type = $1 AND person_id = $2 AND year = 2026"))) {
    // The 2026 signed forms, accepted.
    const { rows: [person] } = await c.query(`SELECT phone, sport_id, profile FROM ${athlete ? 'athletes' : 'coaches'} WHERE id = $1`, [id]);
    const { rows: [sub] } = await c.query(`INSERT INTO form_submissions(person_type, person_id, year, programme_id, details, status, reviewed_by, reviewed_at, created_by)
      VALUES ($1,$2,2026,(SELECT t.id FROM programme_people pp JOIN team_programmes t ON t.id = pp.programme_id WHERE t.season = 2026 AND pp.person_type = $1 AND pp.person_id = $2 ORDER BY t.id LIMIT 1),
        $4,'accepted',$3,now(),$3) RETURNING id`, [p.kind, id, admin, JSON.stringify(detailsOf(p.kind, person))]);
    for (const slot of athlete ? ['contract_athlete_1', 'record_athlete'] : ['record_coach']) {
      const f = await store('submissions', await scan(slot.startsWith('contract') ? 'Signed contract' : 'Signed individual record', [`Name: ${name}`, 'Year: 2026']), `${slot}-${p.fe}-${p.ge}.pdf`, ['pdf']);
      await c.query(`INSERT INTO form_submission_files(submission_id, slot, file_key, file_name, file_mime, file_size, file_sha256, uploaded_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [sub.id, slot, f.key, f.name, f.mime, f.size, f.sha256, admin]);
    }

    }
    if (!(await has("SELECT 1 FROM person_tests WHERE person_type = $1 AND person_id = $2"))) {
    // Test results (players): two tests in 2026, in the preparation, pre-competition and competition phases.
    if (athlete) {
      const base = (n) => Number((n + (i % 5) * 0.4).toFixed(1));
      for (const [discipline, prep, pre, comp] of /** @type {[string, number[], number[], number[]][]} */ ([['លោតខ្ពស់ (cm)', [base(52), base(55), base(57)], [base(57), base(58)], [base(58), base(60)]],
        ['រត់ ២០ ម៉ែត្រ (វិនាទី)', [3.4, 3.3, 3.25], [3.24, 3.22], [3.2, 3.15]]])) {
        for (const [phase, results, month] of /** @type {[string, number[], number][]} */ ([['preparation', prep, 1], ['pre_competition', pre, 4], ['competition', comp, 6]])) {
          await c.query(`INSERT INTO person_tests(person_type, person_id, sport_type, discipline, sequence_type, year, phases, created_by) VALUES ($1,$2,'បាល់បោះ',$3,$4,2026,$5,$6)`,
            [p.kind, id, discipline, phase, JSON.stringify(results.map((r, k) => ({ date: `2026-${String(month + k).padStart(2, '0')}-15`, result: String(r) }))), admin]);
        }
      }
    }

    }
    if (!(await has("SELECT 1 FROM bank_proofs WHERE person_type = $1 AND person_id = $2"))) {
    // Bank book, verified.
    const bank = await store('bank', await scan('ACLEDA bank book', [`Account holder: ${name}`, `Account number: ${p.bankAccount}`, 'Currency: KHR']), `bank-book-${p.fe}-${p.ge}.pdf`, ['pdf']);
    await c.query(`INSERT INTO bank_proofs(person_type, person_id, file_key, file_name, file_mime, file_size, file_sha256, status, uploaded_by, reviewed_by, reviewed_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'verified',$8,$8,now())`, [p.kind, id, bank.key, bank.name, bank.mime, bank.size, bank.sha256, admin]);
    }
}

/** @type {any[]} */
const people = [
  ...COACHES.map(([fk, gk, fe, ge, gender, dob, nationality, assistant, teams, x]) => ({ kind: 'coach', fk, gk, fe, ge, gender, dob, nationality, assistant, teams, team: teams[0], x })),
  ...DEVELOPMENT.map(([fk, gk, fe, ge, gender, dob, position, height, x]) => ({ kind: 'athlete', fk, gk, fe, ge, gender, dob, nationality: 'KH', position, height, teams: ['development'], team: 'development', x })),
  ...NATIONAL.map(([fk, gk, fe, ge, gender, dob, position, height, x]) => ({ kind: 'athlete', fk, gk, fe, ge, gender, dob, nationality: 'KH', position, height, teams: ['national'], team: 'national', x })),
];


/* ---------------------------------------------------------------- --org=CODE: fill in an existing organization */

const ORG = (process.argv.find((a) => a.startsWith('--org=')) || '').slice(6).trim();
const SCHOOLS = ['វិទ្យាល័យព្រះស៊ីសុវត្ថិ', 'វិទ្យាល័យបាក់ទូក', 'វិទ្យាល័យសន្ធរម៉ុក', 'វិទ្យាល័យឥន្ទ្រទេវី', 'វិទ្យាល័យព្រះយុគន្ធរ', 'East West International School'];
const UNIS = [['សាកលវិទ្យាល័យភូមិន្ទភ្នំពេញ', 'អប់រំកាយ និងកីឡា'], ['វិទ្យាស្ថានជាតិអប់រំកាយ និងកីឡា', 'គរុកោសល្យកីឡា'], ['សាកលវិទ្យាល័យន័រតុន', 'គ្រប់គ្រងពាណិជ្ជកម្ម']];
const WORKS = [['មន្ត្រី', 'ការិយាល័យកីឡា', 'នាយកដ្ឋានកីឡា', 'អគ្គនាយកដ្ឋានកីឡា', 'ក្រសួងអប់រំ យុវជន និងកីឡា'],
  ['ពលបាល', 'ការិយាល័យកីឡា', 'នាយកដ្ឋានអប់រំកាយ', 'អគ្គនាយកដ្ឋាននយោបាយ', 'ក្រសួងការពារជាតិ']];
const isEmpty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
/** What is already entered wins; invented values only fill what is empty (also inside nested parts such as the school). */
function keepEntered(cur, gen) {
  if (isEmpty(cur)) return gen;
  if (gen && typeof cur === 'object' && typeof gen === 'object' && !Array.isArray(cur) && !Array.isArray(gen)) {
    const out = { ...gen };
    for (const [k, v] of Object.entries(cur)) out[k] = keepEntered(v, gen[k]);
    return out;
  }
  return cur;
}
const ageOn = (dob, on) => { if (!dob) return null; const [y, m, d] = String(dob).slice(0, 10).split('-').map(Number); const [Y, M, D] = on.split('-').map(Number); return Y - y - (M < m || (M === m && D < d) ? 1 : 0); };
const splitName = (full) => { const [a, ...b] = String(full || '').trim().split(/\s+/); return [a || '', b.join(' ')]; };

if (ORG) {
  const { openProfile } = await import('../src/lib/profile.js');
  const { rows: [org] } = await pool.query('SELECT id, code, name_km, sport_id FROM departments WHERE lower(code) = lower($1)', [ORG]);
  if (!org) {
    const { rows } = await pool.query("SELECT code, name_km FROM departments WHERE status = 'active' ORDER BY code");
    console.error(`No organization with the short name "${ORG}". Short names: ${rows.map((r) => `${r.code} (${r.name_km})`).join(', ')}`);
    process.exit(1);
  }
  const result = await withTx(async (c) => {
    const sport = org.sport_id ?? (await c.query(`INSERT INTO sports(code, name_km, name_en) VALUES ('BB', 'បាល់បោះ', 'Basketball')
      ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id`)).rows[0].id;
    const programmes = Object.fromEntries((await c.query('SELECT team, id FROM team_programmes WHERE season = 2026')).rows.map((r) => [r.team, r.id]));
    const admin = (await c.query("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key = 'super_admin' ORDER BY u.id LIMIT 1")).rows[0]?.id ?? null;
    const counts = { coaches: 0, athletes: 0, files: 0, skipped: [] };
    const store = async (area, buffer, name, types) => { counts.files += 1; return saveFile(area, { buffer, originalname: name }, types); };
    const coaches = (await c.query("SELECT *, 'coach' AS kind FROM coaches WHERE department_id = $1 AND status <> 'archived' ORDER BY is_intern, id", [org.id])).rows;
    const athletes = (await c.query("SELECT *, 'athlete' AS kind FROM athletes WHERE department_id = $1 AND status <> 'archived' ORDER BY id", [org.id])).rows;
    const head = coaches.find((x) => !x.is_intern)?.id ?? coaches[0]?.id ?? null;
    for (const [i, row] of [...coaches, ...athletes].entries()) {
      const athlete = row.kind === 'athlete';
      const [fk, gk] = row.last_name_km || row.given_name_km ? [row.last_name_km || '', row.given_name_km || ''] : splitName(row.full_name_km);
      const [fe, ge] = row.last_name_en || row.given_name_en ? [row.last_name_en || '', row.given_name_en || ''] : splitName(row.full_name_en);
      const age = ageOn(row.date_of_birth, '2026-01-01') ?? 20;
      const level = row.level || (athlete && age > 17 ? 'senior' : 'development');
      const team = level === 'senior' ? 'national' : 'development';
      const cur = openProfile(row.profile || {}, true) || {};
      const foreign = row.nationality && row.nationality !== 'KH';
      const occ = cur.occupation || (!athlete ? (foreign ? 'none' : 'civil_servant') : age < 18 ? 'student' : age <= 23 ? 'university' : ['civil_servant', 'private', 'contract_officer'][i % 3]);
      /** @type {Record<string, any>} */
      const x = { occupation: occ, role: athlete ? undefined : row.is_intern ? 'គ្រូជំនួយ' : 'គ្រូបង្វឹក', certificate: row.qualification || (row.is_intern ? 'FIBA Coach Level 1' : 'FIBA Coach Level 2'),
        married: age > 30 && i % 2 === 0, rank: team === 'national' ? 'ជើងឯក' : undefined, sea: athlete && team === 'national' && i % 2 ? 'មេដាយសំរិទ្ធ (3x3)' : undefined,
        ...(foreign ? { foreign: { engagement: 'agreement' } } : {}) };
      if (occ === 'student') x.school = [SCHOOLS[i % SCHOOLS.length], PP, String(Math.min(12, Math.max(7, age - 5))), 'ABCD'[i % 4], ['ព្រឹក', 'ល្ងាច'][i % 2], i % 4 === 3 ? 'private' : 'public'];
      if (occ === 'university') { const [n, m] = UNIS[i % UNIS.length]; x.university = [n, m, String(Math.min(4, Math.max(1, age - 17))), String(20 + (i % 10)), ['ព្រឹក', 'ល្ងាច', 'សៅរ៍-អាទិត្យ'][i % 3], i % 3 === 2 ? 'private' : 'public']; }
      if (occ === 'civil_servant' || occ === 'contract_officer') { x.work = WORKS[i % WORKS.length]; x.contract = occ === 'contract_officer'; }
      const passportDoc = (await c.query("SELECT doc_number, expiry_date FROM documents WHERE holder_type = $1 AND holder_id = $2 AND doc_type = 'passport' ORDER BY expiry_date DESC NULLS LAST LIMIT 1", [row.kind, row.id])).rows[0];
      const height = cur.height_cm || (row.gender === 'female' ? 162 + (i * 3) % 16 : 172 + (i * 5) % 24);
      const p = { kind: row.kind, fk, gk, fe: fe || fk, ge: ge || gk, gender: row.gender, dob: String(row.date_of_birth || '2005-01-01').slice(0, 10), nationality: row.nationality || 'KH',
        position: ['PG', 'SG', 'SF', 'PF', 'C'][i % 5], height, team, teams: [team], assistant: row.is_intern, x,
        idNo: row.national_id || cur.id_card_no || fakeId(), bankAccount: fakeAccount(i + 40),
        passportNo: passportDoc?.doc_number || cur.passport_no || `N${(athlete ? 3000000 : 3500000) + row.id}`, licPrefix: String(org.code).toUpperCase(), passportExpiry: passportDoc?.expiry_date || cur.passport_expiry || `20${29 + (i % 4)}-0${1 + (i % 9)}-15` };
      const parsed = profileSchema.safeParse(keepEntered(cur, profileFields(p, i)));
      if (!parsed.success) { counts.skipped.push(`${row.full_name_en}: ${parsed.error.issues[0].message}`); continue; }
      const photo = row.photo_key ? null : await store('photos', await portrait(`${(p.fe[0] || '?')}${(p.ge[0] || '')}`, row.gender === 'female', i), `photo-${p.fe}-${p.ge}.jpg`, ['jpg']);
      await c.query(`UPDATE ${athlete ? 'athletes' : 'coaches'} SET profile = $2, phone = COALESCE(phone, $3), photo_key = COALESCE(photo_key, $4), level = COALESCE(level, $5),
          sport_id = COALESCE(sport_id, $6) ${athlete ? ', national_id = COALESCE(national_id, $7), address = COALESCE(address, $8), coach_id = COALESCE(coach_id, $9)'
          : ', email = COALESCE(email, $7), qualification = COALESCE(qualification, $8)'} WHERE id = $1`,
      [row.id, JSON.stringify(sealProfile(parsed.data, row.profile)), fakePhone(i + 40), photo?.key ?? null, level, sport,
        ...(athlete ? [p.idNo, `ផ្ទះលេខ ${20 + i * 3}, ${PLACES[(i + 3) % PLACES.length].join(', ')}`, head] : [`${slug(p.fe, p.ge)}@example.invalid`, x.certificate])]);
      const registered = (await c.query('SELECT 1 FROM programme_people r JOIN team_programmes t ON t.id = r.programme_id WHERE t.season = 2026 AND r.person_type = $1 AND r.person_id = $2', [row.kind, row.id])).rowCount;
      if (!registered && programmes[team]) await c.query('INSERT INTO programme_people(programme_id, person_type, person_id, added_by) VALUES ($1,$2,$3,$4)', [programmes[team], row.kind, row.id, admin]);
      await addExtras(c, { admin, sport, store }, p, row.id, i, true);
      if (athlete) counts.athletes += 1; else counts.coaches += 1;
    }
    return counts;
  });
  console.log(`${org.name_km} (${org.code}): filled in ${result.coaches} coaches and ${result.athletes} players (${result.files} files added).`);
  console.log('Only empty details were filled; everything already entered was kept. People without a 2026 team were registered by their team (ឈុតធំ → ជម្រើសជាតិ, ថ្នាល → ថ្នាល).');
  if (result.skipped.length) console.log(`Not changed (their existing details did not pass the checks): ${result.skipped.join('; ')}`);
  await pool.end();
  process.exit(0);
}

/* ---------------------------------------------------------------- default: the made-up federation BB-TEST */

if (process.argv.includes('--remove')) {
  await reset();
  console.log((await pool.query('SELECT 1 FROM departments WHERE code = $1', [CODE])).rowCount ? 'Not removed.' : `The sample basketball federation (${CODE}) is gone.`);
  await pool.end();
  process.exit(0);
}
if (process.argv.includes('--reset')) await reset();
if ((await pool.query('SELECT 1 FROM departments WHERE code = $1', [CODE])).rowCount) {
  console.error(`The sample basketball federation (${CODE}) is already there. Run with -- --reset to make it again.`);
  process.exit(1);
}

const summary = await withTx(async (c) => {
  const sport = (await c.query(`INSERT INTO sports(code, name_km, name_en) VALUES ('BB', 'បាល់បោះ', 'Basketball')
    ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id`)).rows[0].id;
  const dept = (await c.query(`INSERT INTO departments(code, name_km, name_en, sport_id, org_label, group_type, phone, email, address)
    VALUES ($1, 'សហព័ន្ធកីឡាបាល់បោះ (សាកល្បង)', 'Basketball Federation (test)', $2, 'សហព័ន្ធ', 'asian_olympic', '+855 23 000 000', 'basketball@example.invalid',
            'ពហុកីឡដ្ឋានជាតិ, រាជធានីភ្នំពេញ') RETURNING id`, [CODE, sport])).rows[0].id;
  const programmes = Object.fromEntries((await c.query('SELECT team, id FROM team_programmes WHERE season = 2026')).rows.map((r) => [r.team, r.id]));
  if (!programmes.development || !programmes.national) throw new Error('The 2026 teams are missing: run the migrations first.');
  const admin = (await c.query("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key = 'super_admin' ORDER BY u.id LIMIT 1")).rows[0]?.id ?? null;
  const counts = { coaches: 0, athletes: 0, files: 0 };
  const store = async (area, buffer, name, types) => { counts.files += 1; return saveFile(area, { buffer, originalname: name }, types); };
  const coachOf = {};

  for (const [i, p] of people.entries()) {
    const athlete = p.kind === 'athlete';
    p.idNo = fakeId(); p.bankAccount = fakeAccount(i);
    p.passportNo = p.x.foreign?.passport_no || `N${String(2001000 + i * 1311).slice(0, 7)}`;
    p.passportExpiry = p.x.foreign?.passport_expiry || `20${29 + (i % 4)}-0${1 + (i % 9)}-15`;
    const initials = `${p.fe[0]}${p.ge[0]}`;
    const photo = await store('photos', await portrait(initials, p.gender === 'female', i), `photo-${p.fe}-${p.ge}.jpg`, ['jpg']);
    const level = p.teams.includes('national') ? 'senior' : 'development';
    const common = [p.fk, p.gk, p.fe, p.ge, p.gender, p.dob, fakePhone(i), p.nationality, dept, sport, level, photo.key, JSON.stringify(sealProfile(profileSchema.parse(profileFields(p, i))))];
    const id = athlete
      ? (await c.query(`INSERT INTO athletes(last_name_km, given_name_km, last_name_en, given_name_en, full_name_km, full_name_en, gender, date_of_birth, phone, nationality,
            department_id, sport_id, level, photo_key, profile, status, athlete_code, national_id, address, coach_id, joined_on, created_by)
          VALUES ($1,$2,$3,$4,$1 || ' ' || $2,$3 || ' ' || $4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'active',$14,$15,$16,$17,$18,$19) RETURNING id`,
        [...common, `BBT-${String(counts.athletes + 1).padStart(3, '0')}`, p.idNo, `ផ្ទះលេខ ${20 + i * 3}, ${PLACES[(i + 3) % PLACES.length].join(', ')}`,
          coachOf[p.team === 'national' ? 'head' : 'assistant'], p.team === 'national' ? '2019-01-15' : '2024-09-01', admin])).rows[0].id
      : (await c.query(`INSERT INTO coaches(last_name_km, given_name_km, last_name_en, given_name_en, full_name_km, full_name_en, gender, date_of_birth, phone, nationality,
            department_id, sport_id, level, photo_key, profile, status, coach_code, is_intern, qualification, email, joined_on, created_by)
          VALUES ($1,$2,$3,$4,$1 || ' ' || $2,$3 || ' ' || $4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'active',$14,$15,$16,$17,$18,$19) RETURNING id`,
        [...common, `BBT-C${String(counts.coaches + 1).padStart(2, '0')}`, p.assistant, p.x.certificate, `${slug(p.fe, p.ge)}@example.invalid`,
          p.assistant ? '2022-01-10' : '2016-03-01', admin])).rows[0].id;
    if (!athlete) coachOf[p.assistant ? 'assistant' : p.nationality === 'KH' ? 'head' : 'foreign'] = id;
    if (athlete) counts.athletes += 1; else counts.coaches += 1;
    for (const t of p.teams) await c.query('INSERT INTO programme_people(programme_id, person_type, person_id, added_by) VALUES ($1,$2,$3,$4)', [programmes[t], p.kind, id, admin]);

    await addExtras(c, { admin, sport, store }, p, id, i, false);
  }

  // The federation's own account.
  const role = (await c.query("SELECT id FROM roles WHERE key = 'representative'")).rows[0].id;
  const { rows: [u] } = await c.query(
    `INSERT INTO users(username, email, full_name_km, full_name_en, role_id, department_id, status, password_hash)
     VALUES ($1,$2,'អ្នកតំណាងសហព័ន្ធបាល់បោះ (សាកល្បង)','Basketball representative (test)',$3,$4,'active','!')
     ON CONFLICT (username) DO NOTHING RETURNING id`, [REP.username, REP.email, role, dept]);
  if (u) await setPassword(c, u.id, REP.password);
  return { ...counts, account: Boolean(u) };
});

console.log(`Sample basketball federation added (${CODE}): ${summary.coaches} coaches and ${summary.athletes} players, registered to`);
console.log('ក្រុមកីឡាថ្នាល (2026) and ក្រុមកីឡាជម្រើសជាតិ (2026). Every tab of every person is filled in: photo, general, biography,');
console.log(`contract and record details, passport, licence, media pictures, medals, signed forms, test results, bank book (${summary.files} files).`);
if (summary.account) console.log(`Federation account: ${REP.username} / ${REP.password}`);
await pool.end();
