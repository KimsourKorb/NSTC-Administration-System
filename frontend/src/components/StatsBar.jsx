import { UserRound, Users, Dumbbell } from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { useI18n } from '../lib/i18n.jsx';
import { useFetch } from '../lib/hooks.js';
import { fmtNum } from '../lib/format.js';

/** Compact header statistics (coach, male, female, total athletes), as in the original "Basic Data" pages. */
export default function StatsBar() {
  const { L } = useI18n();
  const { can } = useAuth();
  const s = useFetch(can('dashboard.view') ? '/dashboard/summary' : null);
  if (!can('dashboard.view')) return null;
  const d = s.data || {};
  const items = [
    [L('គ្រូបង្វឹក', 'Coach'), (d.totalCoaches ?? 0) + (d.internCoaches ?? 0), Dumbbell, 'coach'],
    [L('កីឡាករ', 'Male athletes'), d.maleAthletes, UserRound, 'male'],
    [L('កីឡាការិនី', 'Female athletes'), d.femaleAthletes, UserRound, 'female'],
    [L('កីឡាករសរុប', 'Total athletes'), d.totalAthletes, Users, 'total'],
  ];
  return (
    <div className="statsbar" aria-live="polite">
      {items.map(([label, value, Icon, kind]) => (
        <div key={kind} className={`statsbar__item statsbar__item--${kind}`}>
          <div>
            <div className="statsbar__label">{label}</div>
            <div className="statsbar__value"><Icon aria-hidden="true" />{s.loading ? '…' : fmtNum(value ?? 0)}</div>
          </div>
          <span className="statsbar__icon"><Icon aria-hidden="true" /></span>
        </div>
      ))}
    </div>
  );
}
