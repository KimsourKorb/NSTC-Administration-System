// The details the official lists need, which must be filled in before a contract or individual record is printed.
// Same rule as backend/src/lib/requiredDetails.js (the server enforces it; this only puts the stars on the page).
const CIVIL = ['civil_servant', 'contract_officer'];

/** The profile paths that are required for this person, given the profile being edited. */
export function requiredPaths({ coach, nationality }, profile = {}) {
  const foreign = Boolean(nationality) && nationality !== 'KH';
  const paths = ['occupation', 'discipline', 'height_cm', 'shirt_size', 'shoe_size'];
  if (!foreign) paths.push('id_card_no');
  if (profile.occupation === 'student') paths.push('school.name', 'school.province', 'school.grade', 'school.academic_year');
  if (profile.occupation === 'university') paths.push('university.name', 'university.major', 'university.year', 'university.academic_year');
  if (CIVIL.includes(profile.occupation)) paths.push('work.position', 'work.unit', 'work.ministry');
  if (coach && foreign) paths.push('passport_no', 'passport_expiry');
  return new Set(paths);
}
