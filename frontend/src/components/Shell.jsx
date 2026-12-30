import { useEffect, useState, useCallback } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Home, Building2, UserRound, Users, Dumbbell, FileBadge, BarChart3, Settings, CalendarDays,
  Menu, Bell, Globe, Maximize, Minimize, LogOut, UserCog, X, Contact, Award, Gavel, BookUser, IdCard, Printer, FileSpreadsheet, GraduationCap, ChevronDown, ChevronLeft, ScanLine,
} from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { eventsInSidebar, settingsVisible } from '../lib/settingsAccess.js';
import { useI18n } from '../lib/i18n.jsx';
import { api } from '../lib/api.js';
import { usePublicSettings } from '../lib/settings.jsx';
import { fmtDateTime } from '../lib/format.js';
import { Avatar, useFeedback } from './ui.jsx';

export const NAV = [
  { to: '/', icon: Home, km: 'ផ្ទាំងគ្រប់គ្រង', en: 'Dashboard', perm: 'dashboard.view', end: true },
  { to: '/departments', icon: Building2, km: 'អង្គភាព', en: 'Organization', perm: 'departments.view' },
  { to: '/users', icon: UserRound, km: 'អ្នកប្រើប្រាស់', en: 'Users', perm: 'users.view' },
  { key: 'people', icon: Contact, km: 'សមាជិក', en: 'People', children: [
    { to: '/presidents', icon: Award, km: 'ប្រធានសហព័ន្ធ', en: 'Presidents', perm: 'officials.view' },
    { to: '/technical-officers', icon: Gavel, km: 'មន្ត្រីបច្ចេកទេស', en: 'Technical Officers', perm: 'officials.view' },
    { to: '/people', icon: BookUser, km: 'សមាជិកទាំងអស់', en: 'All people', anyPerm: ['athletes.view', 'coaches.view', 'officials.view'] },
    { to: '/documents?doc_type=passport', icon: IdCard, km: 'លិខិតឆ្លងដែន', en: 'Passports', perm: 'documents.view' },
    { to: '/documents?doc_type=license', icon: FileBadge, km: 'អាជ្ញាប័ណ្ណ', en: 'Licences', perm: 'documents.view' },
  ] },
  { to: '/form-templates', icon: Printer, km: 'ទម្រង់ឯកសារ', en: 'Forms', perm: 'forms.view' },
  { to: '/cards', icon: IdCard, km: 'ប័ណ្ណសម្គាល់ខ្លួន', en: 'ID cards', perm: 'cards.view' },
  { to: '/checkin', icon: ScanLine, km: 'ស្កេនចូល', en: 'Check-in', anyPerm: ['checkin.create', 'checkin.view'] },
  { to: '/official-lists', icon: FileSpreadsheet, km: 'បញ្ជីរាយនាម', en: 'Official lists', perm: 'athletes.export' },
  { to: '/university-games', icon: GraduationCap, km: 'កីឡាសាកលវិទ្យាល័យអាស៊ាន', en: 'University Games', perm: 'athletes.view' },
  { to: '/events', icon: CalendarDays, km: 'ព្រឹត្តិការណ៍', en: 'Events & calendar', perm: 'events.view', when: (u) => eventsInSidebar(u) },
  { to: '/reports', icon: BarChart3, km: 'របាយការណ៍', en: 'Reports', perm: 'reports.view' },
  // Roles and permissions, events and calendar, audit log and import data are sections of System settings.
  { to: '/settings', icon: Settings, km: 'ការកំណត់ប្រព័ន្ធ', en: 'System settings', when: (u, can) => settingsVisible(can, u) },
  { to: '/account', icon: UserCog, km: 'គណនីរបស់ខ្ញុំ', en: 'My account' },
];

export default function Shell() {
  const { user, can, logout } = useAuth();
  const { L, lang, setLang } = useI18n();
  const settings = usePublicSettings();
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(Boolean(document.fullscreenElement));
  const loc = useLocation();
  const fb = useFeedback();

  useEffect(() => { setOpen(false); }, [loc.pathname]);
  useEffect(() => {
    const h = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);

  const switchLang = () => {
    const next = lang === 'km' ? 'en' : 'km';
    setLang(next);
    api.patch('/auth/preferences', { language: next }).catch(() => {});
  };
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  const doLogout = async () => {
    if (await fb.confirm({ title: L('ចាកចេញពីប្រព័ន្ធ?', 'Sign out?'), body: L('អ្នកនឹងត្រូវចូលម្ដងទៀតដើម្បីបន្ត។', 'You will need to sign in again to continue.'), confirmLabel: L('ចាកចេញ', 'Sign out'), danger: false })) {
      await logout();
    }
  };
  const allowed = (n) => (!n.perm || can(n.perm)) && (!n.anyPerm || n.anyPerm.some(can)) && (!n.when || n.when(user, can));
  const items = NAV.map((n) => (n.children ? { ...n, children: n.children.filter(allowed) } : n)).filter((n) => (n.children ? n.children.length : allowed(n)));
  const instName = lang === 'km' ? settings['institution.name_km'] : settings['institution.name_en'];

  return (
    <div className="nstc app">
      <a className="skip-link" href="#main">{L('រំលងទៅមាតិកា', 'Skip to content')}</a>
      <header className="nstc-topbar app-topbar">
        <div className="nstc-topbar__brand">
          <img src={settings['institution.logo_url'] || '/brand/nstc-logo.png'} alt={L('និមិត្តសញ្ញា NSTC', 'NSTC crest')} />
          <span className="nstc-topbar__name">{instName}</span>
        </div>
        <button className="nstc-iconbtn menu-btn" aria-label={L('ម៉ឺនុយ', 'Menu')} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? <X /> : <Menu />}</button>
        <span className="nstc-topbar__spacer" />
        <Notifications />
        <button className="nstc-lang" onClick={switchLang} aria-label={L('ប្ដូរភាសា', 'Change language')}><Globe size={16} /><span>{lang === 'km' ? 'English' : 'ភាសាខ្មែរ'}</span></button>
        <button className="nstc-iconbtn hide-sm" onClick={toggleFull} aria-label={L('ពេញអេក្រង់', 'Full screen')} title={L('ពេញអេក្រង់', 'Full screen')}>{full ? <Minimize /> : <Maximize />}</button>
        <button className="nstc-iconbtn" onClick={doLogout} aria-label={L('ចាកចេញ', 'Sign out')} title={L('ចាកចេញ', 'Sign out')}><LogOut /></button>
      </header>
      <div className="app-body">
        <nav className={`nstc-sidebar app-sidebar ${open ? 'is-open' : ''}`} aria-label={L('ម៉ឺនុយមេ', 'Main')}>
          <NavLink to="/account" className="nstc-sidebar__user">
            <Avatar name={user.fullNameEn} src={user.hasPhoto ? api.photo(`/users/${user.id}/photo`) : null} />
            <span><span style={{ display: 'block' }}>{lang === 'km' ? user.fullNameKm : user.fullNameEn}</span>
              <span className="sidebar-role">{lang === 'km' ? user.role.nameKm : user.role.nameEn}</span></span>
          </NavLink>
          <ul className="nstc-nav">
            {items.map((n) => (n.children
              ? <NavGroup key={n.key} group={n} />
              : <li key={n.to}><NavLink to={n.to} end={n.end}><n.icon aria-hidden="true" />{L(n.km, n.en)}</NavLink></li>))}
          </ul>
        </nav>
        {open && <div className="sidebar-scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
        <div className="app-main">
          <main id="main" className="nstc-page" tabIndex={-1}><Outlet /></main>
          <footer className="nstc-footer">
            <span>{instName} · {L('ប្រព័ន្ធគ្រប់គ្រង', 'Administration system')} · v{__APP_VERSION__}</span>
            <span>{L('ម៉ោង', 'Time zone')}: {settings['locale.timezone'] || 'Asia/Phnom_Penh'}</span>
          </footer>
        </div>
      </div>
    </div>
  );
}

function Notifications() {
  const { L } = useI18n();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ data: [], unread: 0 });
  const load = useCallback(() => api.get('/notifications', { pageSize: 8 }).then(setData).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);
  const openItem = async (n) => {
    if (!n.read_at) await api.post(`/notifications/${n.id}/read`).catch(() => {});
    setOpen(false); load();
    if (n.link) nav(n.link);
  };
  const readAll = async () => { await api.post('/notifications/read-all'); load(); };
  return (
    <div className="notif">
      <button className="nstc-iconbtn" aria-label={L(`ការជូនដំណឹង (${data.unread} មិនទាន់អាន)`, `Notifications (${data.unread} unread)`)} aria-expanded={open} onClick={() => { setOpen((o) => !o); if (!open) load(); }}>
        <Bell />{data.unread > 0 && <span className="notif__badge">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>
      {open && (
        <div className="notif__menu" role="dialog" aria-label={L('ការជូនដំណឹង', 'Notifications')}>
          <div className="notif__head"><strong>{L('ការជូនដំណឹង', 'Notifications')}</strong>
            {data.unread > 0 && <button className="nstc-btn nstc-btn--ghost nstc-btn--sm" onClick={readAll}>{L('សម្គាល់ថាបានអានទាំងអស់', 'Mark all read')}</button>}
          </div>
          {!data.data.length && <div className="nstc-empty" style={{ padding: 24 }}>{L('មិនមានការជូនដំណឹងទេ', 'No notifications yet')}</div>}
          {data.data.map((n) => (
            <button key={n.id} className={`notif__item ${n.read_at ? '' : 'is-unread'}`} onClick={() => openItem(n)}>
              <span className="notif__title">{L(n.title_km || n.title, n.title)}</span>
              {(n.body_km || n.body) && <span className="notif__body">{L(n.body_km || n.body, n.body || n.body_km)}</span>}
              <span className="notif__time">{fmtDateTime(n.created_at)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Collapsible sidebar group (e.g. People). Opens automatically when one of its pages is current. */
function NavGroup({ group }) {
  const { L } = useI18n();
  const loc = useLocation();
  const current = (to) => {
    const [path, query] = to.split('?');
    if (loc.pathname !== path && !(path !== '/documents' && loc.pathname.startsWith(`${path}/`))) return false;
    return !query || loc.search.includes(query);
  };
  const inside = group.children.some((c) => current(c.to)) || ['/officials/', '/athletes', '/coaches'].some((p) => loc.pathname.startsWith(p));
  const [open, setOpen] = useState(inside);
  useEffect(() => { if (inside) setOpen(true); }, [inside]);
  return (
    <li className={`navgroup ${open ? 'is-open' : ''}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={inside ? 'is-inside' : ''}>
        <group.icon aria-hidden="true" />{L(group.km, group.en)}
        <span className="navgroup__chev">{open ? <ChevronDown /> : <ChevronLeft />}</span>
      </button>
      {open && (
        <ul className="nstc-nav nstc-nav__sub">
          {group.children.map((c) => (
            <li key={c.to}><Link to={c.to} className={current(c.to) ? 'active' : ''} aria-current={current(c.to) ? 'page' : undefined}><c.icon aria-hidden="true" />{L(c.km, c.en)}</Link></li>
          ))}
        </ul>
      )}
    </li>
  );
}
