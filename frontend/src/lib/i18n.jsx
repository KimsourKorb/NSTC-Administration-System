// Khmer / English. Labels are written inline as L('ខ្មែរ', 'English') so both languages stay side by side.
import { createContext, useContext, useMemo, useState, useCallback, useEffect } from 'react';

const I18nContext = createContext(null);
const KEY = 'nstc.lang';

function readStored() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

export function I18nProvider({ children, defaultLang = 'km' }) {
  const [lang, setLangState] = useState(() => readStored() || defaultLang);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const setLang = useCallback((l) => {
    setLangState(l);
    try { localStorage.setItem(KEY, l); } catch { /* storage unavailable */ }
  }, []);
  const value = useMemo(() => ({
    lang, setLang,
    L: (km, en) => (lang === 'km' ? km : en),
    /** Pick row[`${base}_km`] or row[`${base}_en`], falling back to the other language. */
    nm: (row, base = 'name') => (row ? (lang === 'km' ? row[`${base}_km`] || row[`${base}_en`] : row[`${base}_en`] || row[`${base}_km`]) : ''),
  }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export const useI18n = () => useContext(I18nContext);

export const STATUS = {
  active: ['សកម្ម', 'Active', 'success'], inactive: ['អសកម្ម', 'Inactive', ''], suspended: ['ផ្អាក', 'Suspended', 'danger'],
  pending: ['រង់ចាំ', 'Pending', 'warning'], archived: ['ទុកក្នុងបណ្ណសារ', 'Archived', ''], revoked: ['ដកហូត', 'Revoked', 'danger'],
  valid: ['មានសុពលភាព', 'Valid', 'success'], expiring: ['ជិតផុតកំណត់', 'Expiring', 'warning'], expired: ['ផុតកំណត់', 'Expired', 'danger'],
  success: ['ជោគជ័យ', 'Success', 'success'], failure: ['បរាជ័យ', 'Failure', 'danger'], denied: ['បដិសេធ', 'Denied', 'warning'],
};
export const GENDER = { male: ['ប្រុស', 'Male'], female: ['ស្រី', 'Female'], other: ['ផ្សេងៗ', 'Other'] };
export const CATEGORY = { general: ['ទូទៅ', 'General'], competition: ['ការប្រកួត', 'Competition'], training: ['ហ្វឹកហាត់', 'Training'], meeting: ['ប្រជុំ', 'Meeting'] };
export const DOC_TYPE = { license: ['អាជ្ញាប័ណ្ណ', 'Licence'], passport: ['លិខិតឆ្លងដែន', 'Passport'] };
export const ACTION = { view: ['មើល', 'View'], create: ['បង្កើត', 'Create'], edit: ['កែប្រែ', 'Edit'], delete: ['លុប', 'Delete'], approve: ['អនុម័ត', 'Approve'], export: ['នាំចេញ', 'Export'], manage: ['គ្រប់គ្រង', 'Manage'] };
export const MODULE = {
  dashboard: ['ផ្ទាំងគ្រប់គ្រង', 'Dashboard'], users: ['អ្នកប្រើប្រាស់', 'Users'], roles: ['តួនាទី', 'Roles'], departments: ['អង្គភាព', 'Departments'],
  sports: ['ប្រភេទកីឡា', 'Sports'], athletes: ['កីឡាករ', 'Athletes'], coaches: ['គ្រូបង្វឹក', 'Coaches'], documents: ['ឯកសារ', 'Documents'],
  events: ['ព្រឹត្តិការណ៍', 'Events'], reports: ['របាយការណ៍', 'Reports'], audit: ['កំណត់ហេតុសវនកម្ម', 'Audit log'], settings: ['ការកំណត់', 'Settings'], auth: ['ការចូលប្រើ', 'Sign-in'],
  forms: ['ទម្រង់ឯកសារ', 'Forms'],
  cards: ['ប័ណ្ណសម្គាល់ខ្លួន', 'ID cards'],
  imports: ['នាំចូលទិន្នន័យ', 'Import data'], lists: ['បញ្ជីរាយនាម', 'Official lists'], teams: ['រដូវកាលក្រុម', 'Team seasons'],
  checkin: ['ស្កេនចូល (កូដ QR)', 'Check-in (QR code)'],
};
export const GROUP_TYPE = {
  core: ['កីឡាចាំបាច់', 'Core sports'], asian_olympic: ['កីឡាអូឡាំពិកអាស៊ី', 'Asian Olympics'],
  paralympic: ['ប៉ារ៉ាឡាំពិក', 'Paralympic'], other: ['កីឡាផ្សេងៗ', 'Other'],
};
export const PERSON_ROLE = {
  athlete: ['កីឡាករ', 'Athlete'], coach: ['គ្រូបង្វឹក', 'Coach'], intern_coach: ['គ្រូបង្វឹកកម្មសិក្សា', 'Intern Coach'],
  president: ['ប្រធាន', 'President'], technical_officer: ['មន្ត្រីបច្ចេកទេស', 'Technical Officer'],
  inspector: ['អ្នកត្រួតពិនិត្យ', 'Inspector'], manager: ['អ្នកគ្រប់គ្រងក្រុម', 'Manager'],
};
export const LEVEL = { senior: ['ឈុតធំ', 'Senior team'], development: ['ថ្នាល', 'Development squad'] };
export const VERIFICATION = { verified: ['បានផ្ទៀងផ្ទាត់', 'Verified', 'success'], requesting: ['កំពុងស្នើ', 'Requesting', 'warning'], rejected: ['បានបដិសេធ', 'Rejected', 'danger'] };
export const MEDAL_STATUS = { accepted: ['បានទទួលយក', 'Accepted', 'success'], requesting: ['កំពុងស្នើ', 'Requesting', 'warning'], rejected: ['បានបដិសេធ', 'Rejected', 'danger'] };
export const MEDAL = { gold: ['មាស', 'Gold'], silver: ['ប្រាក់', 'Silver'], bronze: ['សំរិទ្ធ', 'Bronze'] };
/** Person kind → API base path. */
export const KIND_BASE = { athlete: 'athletes', coach: 'coaches', official: 'officials' };
/** Job titles on the president / technical officer form, per role. */
export const JOB_TITLE = {
  federation_president: ['ប្រធានសហព័ន្ធ', 'Federation President'], vice_president: ['អនុប្រធានសហព័ន្ធ', 'Vice President'],
  secretary_general: ['អគ្គលេខាធិការ', 'Secretary-General'],
  international_referee: ['អាជ្ញាកណ្ដាលអន្តរជាតិ', 'International Referee'], national_referee: ['អាជ្ញាកណ្ដាលថ្នាក់ជាតិ', 'National Referee'],
  judge: ['ចៅក្រម', 'Judge'], technical_delegate: ['ប្រតិភូបច្ចេកទេស', 'Technical Delegate'],
};
export const ROLE_JOB_TITLES = {
  president: ['federation_president', 'vice_president', 'secretary_general'],
  technical_officer: ['international_referee', 'national_referee', 'judge', 'technical_delegate'],
};
/** People who belong to All people (presidents and technical officers have their own pages). */
export const REGISTRY_ROLES = ['athlete', 'coach', 'intern_coach', 'inspector', 'manager'];
export const FEDERATION_PAGES = {
  president: { km: 'ប្រធានសហព័ន្ធ', en: 'Presidents', oneKm: 'ប្រធានសហព័ន្ធ', oneEn: 'President', path: '/presidents' },
  technical_officer: { km: 'មន្ត្រីបច្ចេកទេស', en: 'Technical Officers', oneKm: 'មន្ត្រីបច្ចេកទេស', oneEn: 'Technical Officer', path: '/technical-officers' },
};

/** Printable forms: the team a form belongs to, the kind of document, and who it is for. */
// Team programmes per season: People are registered to them (ក្រុមកីឡាជម្រើសជាតិ (2026) …).
export const TEAM_PROGRAMME = {
  national: ['ក្រុមកីឡាជម្រើសជាតិ', 'National team'], development: ['ក្រុមកីឡាថ្នាល', 'Development team'],
  youth_para: ['ក្រុមយុវជនពិការ', 'Youth para team'], national_para: ['ក្រុមជម្រើសជាតិជនពិការ', 'National para team'],
};
export const TEAM = { national: ['ក្រុមជម្រើសជាតិ', 'National team'], development: ['ក្រុមកីឡាថ្នាល', 'Development team'] };
export const FORM_DOC = { contract: ['កិច្ចសន្យា', 'Contract'], record: ['សលាកបត្រឯកត្តជន', 'Individual record'] };
export const FORM_GROUP = { athlete: ['កីឡាករ កីឡាការិនី', 'Athletes'], coach: ['គ្រូបង្វឹក គ្រូជំនួយ', 'Coaches and assistant coaches'] };
export const OCCUPATION = {
  student: ['សិស្ស', 'School student'], university: ['និស្សិត', 'University student'], civil_servant: ['មន្ត្រីរាជការ', 'Civil servant'],
  contract_officer: ['មន្ត្រីជាប់កិច្ចសន្យា', 'Contract officer'], private: ['ការងារឯកជន', 'Private sector'], none: ['គ្មានការងារ', 'No occupation'],
};
export const SHIFT = { morning: ['ព្រឹក', 'Morning'], evening: ['ល្ងាច', 'Evening'], full_time: ['ពេញម៉ោង', 'Full time'] };
export const CLASS_DAYS = { weekday: ['ចន្ទ-សុក្រ', 'Monday – Friday'], weekend: ['សៅរ៍-អាទិត្យ', 'Saturday – Sunday'] };
export const LANGUAGE_LEVEL = { none: ['មិនចេះ', 'None'], weak: ['ខ្សោយ', 'Weak'], fair: ['មធ្យម', 'Fair'], good: ['ល្អ', 'Good'], excellent: ['ល្អណាស់', 'Very good'] };
export const MARITAL = { single: ['នៅលីវ', 'Single'], married: ['មានគ្រួសារ', 'Married'] };

/** ID cards: the details printed on a card, in the order they are listed in the design editor. */
export const CARD_FIELD = {
  photo: ['រូបថត', 'Photo'], number: ['លេខប័ណ្ណ', 'Card number'], sport: ['ប្រភេទកីឡា', 'Sport'], role: ['តួនាទី', 'Role'],
  name_km: ['គោត្តនាម-នាម', 'Name in Khmer'], name_latin: ['អក្សរឡាតាំង', 'Name in Latin'], dob: ['ថ្ងៃខែឆ្នាំកំណើត', 'Date of birth'],
  issue_line1: ['កាលបរិច្ឆេទចេញប័ណ្ណ បន្ទាត់ទី១', 'Issue date, line 1'], issue_line2: ['កាលបរិច្ឆេទចេញប័ណ្ណ បន្ទាត់ទី២', 'Issue date, line 2'],
  validity: ['សុពលភាព', 'Validity'],
  qr: ['កូដ QR សម្រាប់ស្កេនចូល', 'Check-in QR code'],
};
export const CARD_FONT = { moul: ['Khmer OS Muol Light', 'Khmer OS Muol Light'], siemreap: ['Khmer OS Siemreap', 'Khmer OS Siemreap'], latin: ['Roboto Condensed (ឡាតាំង)', 'Roboto Condensed (Latin)'] };
