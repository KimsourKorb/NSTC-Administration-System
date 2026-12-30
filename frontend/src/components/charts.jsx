import { useState } from 'react';
import {
  Chart as ChartJS, CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip, Legend, Filler,
} from 'chart.js';
import { Bar, Line } from 'react-chartjs-2';
import { Table2, BarChart3 } from 'lucide-react';
import { useI18n } from '../lib/i18n.jsx';

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip, Legend, Filler);

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
ChartJS.defaults.font.family = '"Kantumruy Pro", system-ui, sans-serif';
ChartJS.defaults.font.size = 12;
ChartJS.defaults.color = '#5b6573';

/** Series colours come from the design tokens (validated categorical palette). */
export const SERIES = {
  male: () => css('--chart-male'), female: () => css('--chart-female'), coach: () => css('--chart-coach'), intern: () => css('--chart-intern'),
  action: () => css('--action'), success: () => css('--success'), warning: () => css('--warning'), danger: () => css('--danger'), muted: () => '#a9b0ba',
};

/** Chart.js options shared by the bar charts. @returns {any} */
const base = (horizontal = false, stacked = false) => ({
  responsive: true,
  maintainAspectRatio: false,
  indexAxis: horizontal ? 'y' : 'x',
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: { position: 'top', labels: { boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 2 } },
    tooltip: { backgroundColor: '#1f2933', padding: 10, titleFont: { weight: '600' }, boxPadding: 4 },
  },
  scales: {
    x: { stacked, grid: { display: horizontal, color: '#eceef1' }, border: { display: false }, ticks: horizontal ? { precision: 0 } : { maxRotation: 50, autoSkip: false } },
    y: { stacked, beginAtZero: true, grid: { display: !horizontal, color: '#eceef1' }, border: { display: false }, ticks: horizontal ? {} : { precision: 0 } },
  },
});

const barDs = (label, data, color) => ({ label, data, backgroundColor: color, borderRadius: 4, borderSkipped: 'start', borderColor: '#ffffff', borderWidth: { top: 0, right: 1, left: 1, bottom: 0 }, maxBarThickness: 26 });
const lineDs = (label, data, color) => ({ label, data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, pointBorderColor: '#fff', pointBorderWidth: 2, tension: 0.25 });

/** A chart with a toggle to an equivalent data table (accessibility and exact values). */
export function ChartView({ type = 'bar', labels, series, height = 320, horizontal = false, stacked = false, caption }) {
  const { L } = useI18n();
  const [asTable, setAsTable] = useState(false);
  const datasets = series.map((s) => (type === 'line' ? lineDs(s.label, s.data, s.color) : barDs(s.label, s.data, s.color)));
  const Chart = type === 'line' ? Line : Bar;
  return (
    <figure className="chartview">
      <div className="chartview__bar">
        {caption && <figcaption>{caption}</figcaption>}
        <button className="nstc-btn nstc-btn--sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? <><BarChart3 />{L('បង្ហាញក្រាហ្វ', 'Show chart')}</> : <><Table2 />{L('បង្ហាញតារាង', 'Show table')}</>}
        </button>
      </div>
      {asTable ? (
        <div className="nstc-tablewrap">
          <table className="nstc-table">
            <thead><tr><th scope="col">{L('ធាតុ', 'Item')}</th>{series.map((s) => <th key={s.label} className="num" scope="col">{s.label}</th>)}</tr></thead>
            <tbody>{labels.map((l, i) => <tr key={l}><th scope="row" style={{ fontWeight: 400, background: 'none' }}>{l}</th>{series.map((s) => <td key={s.label} className="num">{s.data[i] ?? 0}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div style={{ height }} role="img" aria-label={caption}>
          <Chart data={{ labels, datasets }} options={base(horizontal, stacked)} />
        </div>
      )}
    </figure>
  );
}
