import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  LayoutDashboard, Users, UserRound, Dumbbell, GraduationCap, Building2, UserCheck, Clock, BarChart3, TrendingUp, FileBadge, MapPin, Search,
} from 'lucide-react';
import { useI18n } from '../lib/i18n.jsx';
import { useAuth } from '../lib/auth.jsx';
import { useFetch, useList } from '../lib/hooks.js';
import { fmtNum } from '../lib/format.js';
import { ChartView, SERIES } from '../components/charts.jsx';
import { Panel, PageHeader, Tabs, DataTable, ErrorState, Loading, EmptyState } from '../components/ui.jsx';
import EventCalendar from '../components/EventCalendar.jsx';

/** @param {{ label: import('react').ReactNode, value: any, icon: import('react').ElementType, variant?: string, to?: string, loading?: boolean }} props */
function Stat({ label, value, icon: Icon, variant, to, loading }) {
  const body = (
    <>
      <div>
        <div className="nstc-stat__label">{label}</div>
        <div className="nstc-stat__value">{loading ? <span className="nstc-skeleton" style={{ display: 'inline-block', width: 70, height: 26 }} /> : fmtNum(value)}</div>
      </div>
      <span className="nstc-stat__icon"><Icon aria-hidden="true" /></span>
    </>
  );
  const cls = `nstc-stat ${variant ? `nstc-stat--${variant}` : ''}`;
  return to ? <Link to={to} className={`${cls} stat-link`}>{body}</Link> : <div className={cls}>{body}</div>;
}

export default function Dashboard() {
  const { L, nm } = useI18n();
  const { can } = useAuth();
  const summary = useFetch('/dashboard/summary');
  const s = summary.data || {};
  const loading = summary.loading;

  return (
    <>
      <PageHeader title={L('ទិន្នន័យមូលដ្ឋាន', 'Dashboard')} icon={LayoutDashboard} crumbs={L('ទំព័រដើម', 'Home')} />
      {summary.error ? <ErrorState error={summary.error} onRetry={summary.reload} /> : (
        <div className="nstc-stats">
          <Stat label={L('កីឡាករសរុប', 'Total athletes')} value={s.totalAthletes} icon={Users} loading={loading} to={can('athletes.view') ? '/athletes' : undefined} />
          <Stat label={L('កីឡាករ (ប្រុស)', 'Male athletes')} value={s.maleAthletes} icon={UserRound} variant="male" loading={loading} to={can('athletes.view') ? '/athletes?gender=male' : undefined} />
          <Stat label={L('កីឡាការិនី (ស្រី)', 'Female athletes')} value={s.femaleAthletes} icon={UserRound} variant="female" loading={loading} to={can('athletes.view') ? '/athletes?gender=female' : undefined} />
          <Stat label={L('គ្រូបង្វឹក', 'Coaches')} value={s.totalCoaches} icon={Dumbbell} loading={loading} to={can('coaches.view') ? '/coaches?is_intern=false' : undefined} />
          <Stat label={L('គ្រូបង្វឹកកម្មសិក្សា', 'Intern coaches')} value={s.internCoaches} icon={GraduationCap} loading={loading} to={can('coaches.view') ? '/coaches?is_intern=true' : undefined} />
          <Stat label={L('អង្គភាព', 'Departments')} value={s.totalDepartments} icon={Building2} loading={loading} to={can('departments.view') ? '/departments' : undefined} />
          <Stat label={L('អ្នកប្រើសកម្ម', 'Active users')} value={s.activeUsers} icon={UserCheck} loading={loading} to={can('users.view') ? '/users?status=active' : undefined} />
          <Stat label={L('រង់ចាំការអនុម័ត', 'Pending approvals')} value={s.pendingApprovals} icon={Clock} variant="warn" loading={loading}
            to={s.pendingBreakdown?.users ? '/users?status=pending' : s.pendingBreakdown?.athletes ? '/athletes?status=pending' : s.pendingBreakdown?.coaches ? '/coaches?status=pending' : undefined} />
        </div>
      )}

      <Analytics />

      <div className="dash-grid">
        {can('events.view') && (
          <Panel title={L('ព្រឹត្តិការណ៍របស់ខ្ញុំ', 'My events')} icon={MapPin} dark
            actions={<Link className="nstc-btn nstc-btn--sm" to="/settings/events">{L('បើកប្រតិទិន', 'Open calendar')}</Link>}>
            <EventCalendar compact />
          </Panel>
        )}
        <DepartmentOverview nm={nm} />
      </div>
    </>
  );
}

function Analytics() {
  const { L, nm } = useI18n();
  const [tab, setTab] = useState('departments');
  const charts = useFetch('/dashboard/charts');
  const d = charts.data;
  const S = (key, km, en, data) => ({ label: L(km, en), data, color: SERIES[key]() });
  const tabs = [
    { key: 'departments', label: L('កីឡាករតាមអង្គភាព', 'Athlete info'), icon: BarChart3 },
    { key: 'growth', label: L('កំណើនប្រចាំឆ្នាំ', 'Annual growth'), icon: TrendingUp },
    { key: 'trend', label: L('ការចុះឈ្មោះ', 'Registrations'), icon: TrendingUp },
    { key: 'coaches', label: L('គ្រូបង្វឹក', 'Coaches'), icon: Dumbbell },
    { key: 'documents', label: L('អាជ្ញាប័ណ្ណ/លិខិតឆ្លងដែន', 'Licences & passports'), icon: FileBadge },
  ];
  let body;
  if (charts.loading) body = <Loading />;
  else if (charts.error) body = <ErrorState error={charts.error} onRetry={charts.reload} />;
  else if (tab === 'departments') {
    body = d.byDepartment.length ? (
      <ChartView caption={L('កីឡាករ និងគ្រូបង្វឹកតាមអង្គភាព', 'Athletes and coaches by department')} height={380}
        labels={d.byDepartment.map((r) => nm(r))}
        series={[S('male', 'ប្រុស', 'Male', d.byDepartment.map((r) => r.male)), S('female', 'ស្រី', 'Female', d.byDepartment.map((r) => r.female)),
          S('coach', 'គ្រូបង្វឹក', 'Coach', d.byDepartment.map((r) => r.coach)), S('intern', 'គ្រូបង្វឹកកម្មសិក្សា', 'Intern coach', d.byDepartment.map((r) => r.intern))]} />
    ) : <EmptyState title={L('មិនទាន់មានកីឡាករ', 'No athletes registered yet')}>{L('ចុះឈ្មោះកីឡាករដើម្បីមើលស្ថិតិ។', 'Register athletes to see statistics here.')}</EmptyState>;
  } else if (tab === 'growth') {
    body = d.growthByYear.length ? (
      <ChartView type="line" caption={L('ការចុះឈ្មោះថ្មីតាមឆ្នាំ', 'New registrations by year joined')}
        labels={d.growthByYear.map((r) => String(r.year))}
        series={[S('male', 'ប្រុស', 'Male', d.growthByYear.map((r) => r.male)), S('female', 'ស្រី', 'Female', d.growthByYear.map((r) => r.female)),
          S('coach', 'គ្រូបង្វឹក', 'Coach', d.growthByYear.map((r) => r.coach)), S('intern', 'គ្រូបង្វឹកកម្មសិក្សា', 'Intern coach', d.growthByYear.map((r) => r.intern))]} />
    ) : <EmptyState title={L('មិនមានទិន្នន័យ', 'No data yet')} />;
  } else if (tab === 'trend') {
    body = (
      <ChartView type="line" caption={L('ការចុះឈ្មោះ ១២ ខែចុងក្រោយ', 'Records created in the last 12 months')}
        labels={d.registrationTrend.map((r) => r.month)}
        series={[S('action', 'កីឡាករ', 'Athletes', d.registrationTrend.map((r) => r.athletes)), S('coach', 'គ្រូបង្វឹក', 'Coaches', d.registrationTrend.map((r) => r.coaches))]} />
    );
  } else if (tab === 'coaches') {
    body = d.coachesBySport.length ? (
      <ChartView horizontal stacked caption={L('គ្រូបង្វឹកតាមប្រភេទកីឡា', 'Coaches by sport')} height={Math.max(220, d.coachesBySport.length * 34)}
        labels={d.coachesBySport.map((r) => nm(r, 'sport'))}
        series={[S('coach', 'គ្រូបង្វឹក', 'Coaches', d.coachesBySport.map((r) => r.coaches)), S('intern', 'កម្មសិក្សា', 'Interns', d.coachesBySport.map((r) => r.interns))]} />
    ) : <EmptyState title={L('មិនទាន់មានគ្រូបង្វឹក', 'No coaches registered yet')} />;
  } else {
    const docs = d.documents;
    const missing = (r) => Math.max(0, r.athletes - r.valid - r.expired);
    body = (
      <ChartView horizontal stacked height={180} caption={L('កីឡាករតាមស្ថានភាពឯកសារ', 'Athletes by document status')}
        labels={docs.map((r) => (r.doc_type === 'license' ? L('អាជ្ញាប័ណ្ណ', 'Licence') : L('លិខិតឆ្លងដែន', 'Passport')))}
        series={[
          { label: L('មានសុពលភាព', 'Valid'), data: docs.map((r) => r.valid - r.expiring), color: SERIES.success() },
          { label: L('ផុតកំណត់ក្នុង ៣០ ថ្ងៃ', 'Expires within 30 days'), data: docs.map((r) => r.expiring), color: SERIES.warning() },
          { label: L('ផុតកំណត់', 'Expired'), data: docs.map((r) => r.expired), color: SERIES.danger() },
          { label: L('គ្មានឯកសារ', 'None on file'), data: docs.map(missing), color: SERIES.muted() },
        ]} />
    );
  }
  return (
    <Panel title={L('ស្ថិតិ', 'Analytics')} icon={BarChart3} className="mt" bodyClass="">
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="nstc-panel__body">{body}</div>
    </Panel>
  );
}

function Dot({ pct }) {
  const cls = pct >= 100 ? 'nstc-dot nstc-dot--full' : pct > 0 ? 'nstc-dot nstc-dot--partial' : 'nstc-dot';
  return <span className={cls} style={/** @type {import('react').CSSProperties} */ ({ '--pct': `${pct}%` })} title={`${pct}%`} aria-label={`${pct}%`} />;
}

function DepartmentOverview({ nm }) {
  const { L } = useI18n();
  const { can } = useAuth();
  const list = useList('/dashboard/departments');
  const cols = [
    { key: 'name', header: L('ឈ្មោះ', 'Name'), sort: 'name', render: (r) => (can('departments.view') ? <Link to={`/departments/${r.id}`}>{nm(r)}</Link> : nm(r)) },
    { key: 'total_athletes', header: L('កីឡាករសរុប', 'Total athletes'), sort: 'athletes', num: true },
    { key: 'license_pct', header: L('អាជ្ញាប័ណ្ណ', 'Licence'), render: (r) => <><Dot pct={r.license_pct} /> <span className="dot-num">{r.license_pct}%</span></> },
    { key: 'passport_pct', header: L('លិខិតឆ្លងដែន', 'Passport'), render: (r) => <><Dot pct={r.passport_pct} /> <span className="dot-num">{r.passport_pct}%</span></> },
    { key: 'female_pct', header: L('ស្រី', 'Female'), render: (r) => <><Dot pct={r.female_pct} /> <span className="dot-num">{r.female_pct}%</span></> },
  ];
  return (
    <Panel title={L('អង្គភាព', 'Departments')} icon={Building2} bodyClass="">
      <DataTable list={list} columns={cols}
        toolbar={<div className="nstc-inputgroup search"><input className="nstc-input" type="search" placeholder={L('ស្វែងរកអង្គភាព', 'Search departments')} aria-label={L('ស្វែងរកអង្គភាព', 'Search departments')} value={list.query.q} onChange={(e) => list.set({ q: e.target.value })} /><span className="nstc-inputgroup__addon"><Search /></span></div>}
        emptyTitle={L('មិនទាន់មានអង្គភាព', 'No departments yet')} />
    </Panel>
  );
}
