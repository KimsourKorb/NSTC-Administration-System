import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { SearchX } from 'lucide-react';
import { useAuth } from './lib/auth.jsx';
import { useI18n } from './lib/i18n.jsx';
import Shell from './components/Shell.jsx';
import { Loading, EmptyState } from './components/ui.jsx';
import Login, { AuthStep } from './pages/Login.jsx';
import { page, preloadPages } from './lib/pages.jsx';
import { SETTINGS_PERMS, eventsInSidebar } from './lib/settingsAccess.js';

// Each page's code is downloaded when the page is first opened; the others follow in the background (preloadPages).
const Dashboard = page(() => import('./pages/Dashboard.jsx'));
const Users = page(() => import('./pages/Users.jsx'));
const UserDetail = page(() => import('./pages/Users.jsx'), 'UserDetail');
const UserForm = page(() => import('./pages/UserForm.jsx'));
const Departments = page(() => import('./pages/Departments.jsx'));
const DepartmentDetail = page(() => import('./pages/Departments.jsx'), 'DepartmentDetail');
const DepartmentForm = page(() => import('./pages/Departments.jsx'), 'DepartmentForm');
const People = page(() => import('./pages/People.jsx'));
const PersonDetail = page(() => import('./pages/People.jsx'), 'PersonDetail');
const Documents = page(() => import('./pages/Documents.jsx'));
const PeopleRegistry = page(() => import('./pages/PeopleRegistry.jsx'));
const PersonForm = page(() => import('./pages/PersonForm.jsx'));
const OfficialsList = page(() => import('./pages/Officials.jsx'), 'OfficialsList');
const OfficialForm = page(() => import('./pages/Officials.jsx'), 'OfficialForm');
const FormTemplates = page(() => import('./pages/FormTemplates.jsx'));
const Cards = page(() => import('./pages/Cards.jsx'));
const OfficialLists = page(() => import('./pages/OfficialLists.jsx'));
const OfficialListSheet = page(() => import('./pages/OfficialListSheet.jsx'));
const PersonRecord = page(() => import('./pages/PersonRecord.jsx'));
const SubmissionForm = page(() => import('./pages/SubmissionForm.jsx'));
const UniversityGames = page(() => import('./pages/UniversityGames.jsx'));
const Checkin = page(() => import('./pages/Checkin.jsx'));
const Reports = page(() => import('./pages/Admin.jsx'), 'Reports');
const Settings = page(() => import('./pages/Admin.jsx'), 'Settings');
const Account = page(() => import('./pages/Admin.jsx'), 'Account');
const Events = page(() => import('./pages/Admin.jsx'), 'Events');

/** @param {{ perm: string, children?: import('react').ReactNode }} props */
function Guard({ perm, children }) {
  const { can } = useAuth();
  const { L } = useI18n();
  if (perm && !can(perm)) {
    return <EmptyState title={L('អ្នកមិនមានសិទ្ធិចូលទំព័រនេះទេ', 'You do not have access to this page')} action={<Link className="nstc-btn" to="/account">{L('គណនីរបស់ខ្ញុំ', 'My account')}</Link>} />;
  }
  return children;
}

/** Old addresses of pages that moved into System settings: keep bookmarks and notification links working. */
function Moved({ to }) {
  const { search } = useLocation();
  const { id } = useParams();
  return <Navigate to={`${to}${id ? `/${id}` : ''}${search}`} replace />;
}

/** Events & calendar: its own page for organization accounts (in their sidebar), a section of System settings for the Centre. */
function EventsRoute() {
  const { user, can } = useAuth();
  if (eventsInSidebar(user)) return <Guard perm="events.view"><Events /></Guard>;
  return can('events.view') ? <Moved to="/settings/events" /> : <Guard perm="events.view" />;
}

/** @param {{ perms: string[], children?: import('react').ReactNode }} props */
function AnyGuard({ perms, children }) {
  const { can } = useAuth();
  return <Guard perm={perms.find(can) || perms[0]}>{children}</Guard>;
}

function NotFound() {
  const { L } = useI18n();
  return <EmptyState icon={SearchX} title={L('រកមិនឃើញទំព័រ', 'Page not found')} action={<Link className="nstc-btn" to="/">{L('ទៅផ្ទាំងគ្រប់គ្រង', 'Go to the dashboard')}</Link>} />;
}

export default function App() {
  const { loading, user, next, can } = useAuth();
  // Also while the sign-in page is shown, so the first page opens at once after signing in.
  useEffect(() => (loading ? undefined : preloadPages()), [loading]);
  if (loading) return <div className="nstc boot"><Loading /></div>;
  if (!user) return <Login />;
  if (next) return <AuthStep />;
  const G = (perm, el) => <Guard perm={perm}>{el}</Guard>;
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Shell />}>
          {/* Check-in staff have no dashboard: they start on the scanner. */}
          <Route index element={can('dashboard.view') ? <Dashboard /> : can('checkin.create') ? <Navigate to="/checkin" replace /> : <Account />} />
          <Route path="users" element={G('users.view', <Users />)} />
          <Route path="users/new" element={G('users.create', <UserForm key="new" />)} />
          <Route path="users/:id/edit" element={G('users.edit', <UserForm key="edit" />)} />
          <Route path="users/:id" element={G('users.view', <UserDetail />)} />
          <Route path="departments" element={G('departments.view', <Departments />)} />
          <Route path="departments/new" element={G('departments.create', <DepartmentForm key="new" />)} />
          <Route path="departments/:id/edit" element={G('departments.edit', <DepartmentForm key="edit" />)} />
          <Route path="departments/:id" element={G('departments.view', <DepartmentDetail />)} />
          <Route path="athletes" element={G('athletes.view', <People base="athletes" key="a" />)} />
          <Route path="athletes/:id" element={G('athletes.view', <PersonDetail base="athletes" />)} />
          <Route path="coaches" element={G('coaches.view', <People base="coaches" key="c" />)} />
          <Route path="coaches/:id" element={G('coaches.view', <PersonDetail base="coaches" />)} />
          <Route path="people" element={<AnyGuard perms={['athletes.view', 'coaches.view', 'officials.view']}><PeopleRegistry /></AnyGuard>} />
          <Route path="presidents" element={G('officials.view', <OfficialsList role="president" key="pres" />)} />
          <Route path="presidents/new" element={G('officials.create', <OfficialForm role="president" key="pres-new" />)} />
          <Route path="presidents/:id/edit" element={G('officials.edit', <OfficialForm role="president" key="pres-edit" />)} />
          <Route path="technical-officers" element={G('officials.view', <OfficialsList role="technical_officer" key="tech" />)} />
          <Route path="technical-officers/new" element={G('officials.create', <OfficialForm role="technical_officer" key="tech-new" />)} />
          <Route path="technical-officers/:id/edit" element={G('officials.edit', <OfficialForm role="technical_officer" key="tech-edit" />)} />
          <Route path="referees" element={<Navigate to="/technical-officers" replace />} />
          <Route path="people/new" element={<AnyGuard perms={['athletes.create', 'coaches.create', 'officials.create']}><PersonForm key="new" /></AnyGuard>} />
          <Route path="athletes/:id/edit" element={G('athletes.edit', <PersonForm editBase="athletes" key="ea" />)} />
          <Route path="coaches/:id/edit" element={G('coaches.edit', <PersonForm editBase="coaches" key="ec" />)} />
          <Route path="officials/:id/edit" element={G('officials.edit', <PersonForm editBase="officials" key="eo" />)} />
          <Route path="officials/:id" element={G('officials.view', <PersonDetail base="officials" />)} />
          <Route path="documents" element={G('documents.view', <Documents />)} />
          <Route path="reports" element={G('reports.view', <Reports />)} />
          <Route path="cards" element={G('cards.view', <Cards />)} />
          <Route path="official-lists" element={G('athletes.export', <OfficialLists />)} />
          <Route path="official-lists/sheet/:sheet" element={G('athletes.export', <OfficialListSheet />)} />
          <Route path="university-games" element={G('athletes.view', <UniversityGames />)} />
          <Route path="checkin" element={<AnyGuard perms={['checkin.create', 'checkin.view']}><Checkin /></AnyGuard>} />
          <Route path="checkin/:tab" element={<AnyGuard perms={['checkin.create', 'checkin.view']}><Checkin /></AnyGuard>} />
          <Route path="form-templates" element={G('forms.view', <FormTemplates />)} />
          <Route path="athletes/:id/record" element={G('athletes.edit', <PersonRecord base="athletes" key="ra" />)} />
          <Route path="coaches/:id/record" element={G('coaches.edit', <PersonRecord base="coaches" key="rc" />)} />
          <Route path="athletes/:id/submissions/new" element={G('athletes.edit', <SubmissionForm base="athletes" mode="new" key="s-athletes-new" />)} />
          <Route path="athletes/:id/submissions/renew" element={G('athletes.edit', <SubmissionForm base="athletes" mode="renew" key="s-athletes-renew" />)} />
          <Route path="athletes/:id/submissions/:sid/edit" element={G('athletes.edit', <SubmissionForm base="athletes" mode="edit" key="s-athletes-edit" />)} />
          <Route path="coaches/:id/submissions/new" element={G('coaches.edit', <SubmissionForm base="coaches" mode="new" key="s-coaches-new" />)} />
          <Route path="coaches/:id/submissions/renew" element={G('coaches.edit', <SubmissionForm base="coaches" mode="renew" key="s-coaches-renew" />)} />
          <Route path="coaches/:id/submissions/:sid/edit" element={G('coaches.edit', <SubmissionForm base="coaches" mode="edit" key="s-coaches-edit" />)} />
          <Route path="officials/:id/submissions/new" element={G('officials.edit', <SubmissionForm base="officials" mode="new" key="s-officials-new" />)} />
          <Route path="officials/:id/submissions/renew" element={G('officials.edit', <SubmissionForm base="officials" mode="renew" key="s-officials-renew" />)} />
          <Route path="officials/:id/submissions/:sid/edit" element={G('officials.edit', <SubmissionForm base="officials" mode="edit" key="s-officials-edit" />)} />
          <Route path="settings" element={<AnyGuard perms={SETTINGS_PERMS}><Settings /></AnyGuard>} />
          <Route path="settings/:section" element={<AnyGuard perms={SETTINGS_PERMS}><Settings /></AnyGuard>} />
          <Route path="settings/roles/:id" element={G('roles.view', <Settings />)} />
          <Route path="roles" element={<Moved to="/settings/roles" />} />
          <Route path="roles/:id" element={<Moved to="/settings/roles" />} />
          <Route path="events" element={<EventsRoute />} />
          <Route path="audit" element={<Moved to="/settings/audit" />} />
          <Route path="imports" element={<Moved to="/settings/imports" />} />
          <Route path="account" element={<Account />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
