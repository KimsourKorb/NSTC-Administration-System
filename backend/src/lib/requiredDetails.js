// The details an athlete or coach must have before their contract or individual record can be printed: the ones the
// official lists (បញ្ជីរាយនាម) need, so a printed and signed form always matches what the lists will show.
// Marked with a star on the "Fill in details" page; frontend/src/lib/requiredDetails.js keeps the same rule for the stars.
const CIVIL = ['civil_servant', 'contract_officer'];

const LABEL = {
  phone: ['លេខទូរស័ព្ទ (ទម្រង់ចុះឈ្មោះ)', 'Phone (registration form)'],
  occupation: ['មុខរបរ', 'Occupation'],
  discipline: ['វិញ្ញាសា', 'Discipline / event'],
  height_cm: ['កម្ពស់', 'Height'],
  shirt_size: ['ទំហំអាវ', 'Shirt size'],
  shoe_size: ['ទំហំស្បែកជើង', 'Shoe size'],
  id_card_no: ['អត្តសញ្ញាណប័ណ្ណលេខ', 'ID card number'],
  passport_no: ['លិខិតឆ្លងដែនលេខ', 'Passport number'],
  passport_expiry: ['សុពលភាពលិខិតឆ្លងដែន', 'Passport valid until'],
  'school.name': ['សាលា', 'School'],
  'school.province': ['រាជធានី/ខេត្តនៃសាលា', 'School capital / province'],
  'school.grade': ['ថ្នាក់ទី', 'Grade'],
  'school.class_name': ['ថ្នាក់ (ក/ខ/គ ឬ A/B/C)', 'Class (A/B/C)'],
  'school.shift': ['វេនសិក្សា', 'Shift'],
  'school.academic_year': ['ឆ្នាំសិក្សា', 'Academic year'],
  'university.name': ['សាកលវិទ្យាល័យ', 'University'],
  'university.province': ['រាជធានី/ខេត្តនៃសាកលវិទ្យាល័យ', 'University capital / province'],
  'university.major': ['ឯកទេស', 'Major'],
  'university.year': ['ឆ្នាំទី', 'Year of study'],
  'university.generation': ['ជំនាន់ទី', 'Generation'],
  'university.class_days': ['ថ្ងៃសិក្សា (ចន្ទ-សុក្រ / សៅរ៍-អាទិត្យ)', 'Class days (Mon–Fri / Sat–Sun)'],
  'university.shift': ['វេនសិក្សា', 'Shift'],
  'university.academic_year': ['ឆ្នាំសិក្សា', 'Academic year'],
  'work.position': ['តួនាទីក្នុងអង្គភាព', 'Position'],
  'work.office': ['ការិយាល័យ', 'Office'],
  'work.ministry': ['ក្រសួង', 'Ministry'],
  'work.province': ['រាជធានី/ខេត្តនៃអង្គភាព', 'Workplace capital / province'],
};

const isForeign = (person) => Boolean(person.nationality) && person.nationality !== 'KH';

/**
 * The profile paths that must be filled in for this person, given their current details (the occupation decides the
 * school, university or work details). "phone" is a registration field, not a profile one.
 */
export function requiredPaths(person, profile = person.profile || {}) {
  const coach = person.kind === 'coach';
  const foreign = isForeign(person);
  const paths = ['phone', 'occupation', 'discipline', 'height_cm', 'shirt_size', 'shoe_size'];
  if (!foreign) paths.push('id_card_no');
  if (profile.occupation === 'student') paths.push('school.name', 'school.province', 'school.grade', 'school.class_name', 'school.shift', 'school.academic_year');
  if (profile.occupation === 'university') paths.push('university.name', 'university.province', 'university.major', 'university.year', 'university.generation', 'university.class_days', 'university.shift', 'university.academic_year');
  if (CIVIL.includes(profile.occupation)) paths.push('work.position', 'work.office', 'work.ministry', 'work.province');
  if (coach && foreign) paths.push('passport_no', 'passport_expiry');
  return paths;
}

const filled = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const read = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

/**
 * The required details still missing, as [{ key, km, en }]. Values the forms already fall back to count as given:
 * the ID card number from the registration form, and the passport registered under Documents.
 * @param {any} person @param {{ passport?: any, kind?: string }} [opts]
 */
export function missingDetails(person, { passport = null, kind } = {}) {
  const p = { ...person, kind: kind || person.kind };
  const f = person.profile || {};
  const has = (path) => {
    if (path === 'phone') return filled(person.phone);
    if (path === 'id_card_no') return filled(f.id_card_no) || filled(person.national_id);
    if (path === 'passport_no') return filled(f.passport_no) || filled(passport?.doc_number);
    if (path === 'passport_expiry') return filled(f.passport_expiry) || filled(passport?.expiry_date);
    if (path === 'work.office') return filled(f.work?.office) || filled(f.work?.unit);
    return filled(read(f, path));
  };
  return requiredPaths(p, f).filter((path) => !has(path)).map((key) => ({ key, km: LABEL[key][0], en: LABEL[key][1] }));
}
