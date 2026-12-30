import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import kmLocale from '@fullcalendar/core/locales/km';
import enGbLocale from '@fullcalendar/core/locales/en-gb';
import { CalendarDays, MapPin, Users, Clock, Building2, Pencil, Trash2, Plus } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useI18n, CATEGORY } from '../lib/i18n.jsx';
import { useOptions } from '../lib/hooks.js';
import { fmtDateTime, fmtDate, toLocalInput, fromLocalInput } from '../lib/format.js';
import { FormDialog, clean } from './forms.jsx';
import { Modal, useFeedback, FilterSelect } from './ui.jsx';

const COLORS = { general: '--event-general', competition: '--event-competition', training: '--event-training', meeting: '--event-meeting' };
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export default function EventCalendar({ compact = false }) {
  const { L, lang, nm } = useI18n();
  const { can, user } = useAuth();
  const fb = useFeedback();
  const ref = useRef(null);
  const [params, setParams] = useSearchParams();
  const [category, setCategory] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState(null);
  const departments = useOptions('/departments/options');

  // The calendar loads by itself when it opens, when the dates change, and when this function changes (a filter).
  const fetchEvents = useCallback((info, success, failure) => {
    api.get('/events', { start: info.startStr, end: info.endStr, category, department_id: departmentId })
      .then((rows) => success(rows.map((e) => ({
        id: String(e.id), title: e.title, start: e.start_at, end: e.end_at, allDay: e.all_day,
        backgroundColor: cssVar(COLORS[e.category]), borderColor: cssVar(COLORS[e.category]), textColor: '#ffffff', extendedProps: e,
      }))))
      .catch((err) => { failure(err); fb.error(err); });
  }, [category, departmentId, fb]);

  // Deep link from notifications: /events?event=123
  useEffect(() => {
    const id = params.get('event');
    if (!id || compact) return;
    api.get(`/events/${id}`).then(setDetail).catch((err) => fb.error(err));
    params.delete('event'); setParams(params, { replace: true });
  }, [params, setParams, compact, fb]);

  const refetch = () => ref.current?.getApi().refetchEvents();
  const canChange = (e) => can('events.manage') || e.created_by === user.id || (user.role.scope === 'department' && e.department_id === user.departmentId);

  const remove = async (e) => {
    const ok = await fb.confirm({ title: L('លុបព្រឹត្តិការណ៍នេះ?', 'Delete this event?'),
      body: L('អ្នកចូលរួមនឹងទទួលបានការជូនដំណឹងថាព្រឹត្តិការណ៍ត្រូវបានលុបចោល។', 'Participants will be notified that the event was cancelled. This cannot be undone.'), confirmLabel: L('លុប', 'Delete') });
    if (!ok) return;
    try { await api.del(`/events/${e.id}`); fb.success(L('បានលុបព្រឹត្តិការណ៍', 'Event deleted')); setDetail(null); refetch(); } catch (err) { fb.error(err); }
  };

  return (
    <div className={compact ? 'cal cal--compact' : 'cal'}>
      {!compact && (
        <div className="nstc-toolbar" style={{ padding: '0 0 12px', border: 0 }}>
          <FilterSelect label={L('ប្រភេទទាំងអស់', 'All categories')} value={category} onChange={(v) => setCategory(v || '')}
            options={Object.entries(CATEGORY).map(([k, v]) => ({ value: k, label: L(v[0], v[1]) }))} />
          {departments.length > 1 && (
            <FilterSelect label={L('អង្គភាពទាំងអស់', 'All departments')} value={departmentId} onChange={(v) => setDepartmentId(v || '')}
              options={departments.map((d) => ({ value: d.id, label: nm(d) }))} />
          )}
          <span style={{ flex: 1 }} />
          <div className="legend">{Object.entries(CATEGORY).map(([k, v]) => <span key={k}><i style={{ background: `var(${COLORS[k]})` }} />{L(v[0], v[1])}</span>)}</div>
          {can('events.create') && <button className="nstc-btn nstc-btn--primary" onClick={() => setForm({})}><Plus />{L('បង្កើតព្រឹត្តិការណ៍', 'New event')}</button>}
        </div>
      )}
      <FullCalendar
        ref={ref}
        plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
        initialView="dayGridMonth"
        headerToolbar={compact ? { left: 'title', center: '', right: 'prev,next' } : { left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,timeGridDay' }}
        buttonText={{ today: L('ថ្ងៃនេះ', 'Today'), month: L('ខែ', 'Month'), week: L('សប្ដាហ៍', 'Week'), day: L('ថ្ងៃ', 'Day') }}
        locales={[kmLocale, enGbLocale]}
        locale={lang === 'km' ? 'km' : 'en-gb'}
        firstDay={0}
        height={compact ? 520 : 'auto'}
        dayMaxEvents={compact ? 2 : 4}
        events={fetchEvents}
        selectable={!compact && can('events.create')}
        select={(sel) => setForm({ start_at: sel.start, end_at: sel.end, all_day: sel.allDay })}
        eventClick={(info) => { info.jsEvent.preventDefault(); setDetail(info.event.extendedProps); }}
        nowIndicator
      />
      {detail && (
        <Modal title={detail.title} onClose={() => setDetail(null)}
          footer={<>
            {can('events.delete') && canChange(detail) && <button className="nstc-btn nstc-btn--danger" onClick={() => remove(detail)}><Trash2 />{L('លុប', 'Delete')}</button>}
            <span style={{ flex: 1 }} />
            {can('events.edit') && canChange(detail) && <button className="nstc-btn" onClick={() => { setForm(detail); setDetail(null); }}><Pencil />{L('កែប្រែ', 'Edit')}</button>}
            <button className="nstc-btn nstc-btn--primary" onClick={() => setDetail(null)}>{L('បិទ', 'Close')}</button>
          </>}>
          <dl className="deflist">
            <dt><CalendarDays />{L('ប្រភេទ', 'Category')}</dt><dd><span className={`nstc-event nstc-event--${detail.category}`} style={{ display: 'inline-block' }}>{L(...CATEGORY[detail.category])}</span></dd>
            <dt><Clock />{L('ពេលវេលា', 'When')}</dt><dd>{detail.all_day ? `${fmtDate(detail.start_at)} – ${fmtDate(detail.end_at)}` : `${fmtDateTime(detail.start_at)} – ${fmtDateTime(detail.end_at)}`}</dd>
            {detail.location && <><dt><MapPin />{L('ទីកន្លែង', 'Location')}</dt><dd>{detail.location}</dd></>}
            <dt><Building2 />{L('អង្គភាព', 'Department')}</dt><dd>{nm(detail, 'department_name') || L('ទាំងអស់', 'All departments')}</dd>
            <dt><Users />{L('អ្នកចូលរួម', 'Participants')}</dt><dd>{detail.participants?.length ? detail.participants.map((p) => nm(p, 'full_name')).join(', ') : '—'}</dd>
            {detail.reminder_minutes != null && <><dt><Clock />{L('រំលឹក', 'Reminder')}</dt><dd>{L(`${detail.reminder_minutes} នាទីមុន`, `${detail.reminder_minutes} minutes before`)}</dd></>}
          </dl>
          {detail.description && <p style={{ whiteSpace: 'pre-wrap', color: 'var(--ink)' }}>{detail.description}</p>}
          <p className="nstc-field__hint">{L('បង្កើតដោយ', 'Created by')} {detail.created_by_name || '—'} · {fmtDateTime(detail.created_at)}</p>
        </Modal>
      )}
      {form && <EventForm initial={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); refetch(); }} />}
    </div>
  );
}

function EventForm({ initial, onClose, onSaved }) {
  const { L, nm } = useI18n();
  const { can, user } = useAuth();
  const fb = useFeedback();
  const departments = useOptions('/departments/options');
  const users = useOptions(can('users.view') ? '/users/options' : null);
  const editing = Boolean(initial.id);
  const start = initial.start_at ? new Date(initial.start_at) : new Date(Math.ceil(Date.now() / 3600_000) * 3600_000);
  const end = initial.end_at ? new Date(initial.end_at) : new Date(start.getTime() + 3600_000);
  const allDay = Boolean(initial.all_day);
  const init = {
    title: initial.title || '', category: initial.category || 'general', location: initial.location || '', description: initial.description || '',
    all_day: allDay,
    start: allDay ? toLocalInput(start).slice(0, 10) : toLocalInput(start),
    end: allDay ? toLocalInput(new Date(end.getTime() - (initial.id ? 0 : 86400_000))).slice(0, 10) : toLocalInput(end),
    department_id: initial.department_id ?? (user.role.scope === 'department' ? user.departmentId : '') ?? '',
    reminder_minutes: initial.reminder_minutes ?? '',
    participant_ids: (initial.participants || []).map((p) => p.id),
    notify: true,
  };
  const fields = [
    { name: 'title', label: L('ចំណងជើង', 'Title'), required: true, span: 2 },
    { name: 'category', label: L('ប្រភេទ', 'Category'), type: 'select', required: true, options: Object.entries(CATEGORY).map(([k, v]) => ({ value: k, label: L(v[0], v[1]) })) },
    { name: 'location', label: L('ទីកន្លែង', 'Location') },
    { name: 'all_day', label: L('ពេញមួយថ្ងៃ', 'All day'), type: 'checkbox', span: 2 },
    { name: 'start', label: L('ចាប់ផ្ដើម', 'Starts'), required: true, type: 'custom', render: ({ value, onChange, values }) => <input className="nstc-input" type={values.all_day ? 'date' : 'datetime-local'} value={values.all_day ? String(value).slice(0, 10) : (value.length === 10 ? `${value}T08:00` : value)} onChange={(e) => onChange(e.target.value)} /> },
    { name: 'end', label: L('បញ្ចប់', 'Ends'), required: true, type: 'custom', render: ({ value, onChange, values }) => <input className="nstc-input" type={values.all_day ? 'date' : 'datetime-local'} value={values.all_day ? String(value).slice(0, 10) : (value.length === 10 ? `${value}T17:00` : value)} onChange={(e) => onChange(e.target.value)} /> },
    { name: 'department_id', label: L('អង្គភាព', 'Department'), type: 'select', options: departments.map((d) => ({ value: d.id, label: nm(d) })), hint: L('ទុកទំនេរសម្រាប់ព្រឹត្តិការណ៍ទូទាំងប្រព័ន្ធ', 'Leave empty for a system-wide event') },
    { name: 'reminder_minutes', label: L('រំលឹកមុន', 'Reminder'), type: 'select', options: [[15, '15 នាទី', '15 minutes'], [60, '១ ម៉ោង', '1 hour'], [1440, '១ ថ្ងៃ', '1 day'], [10080, '១ សប្ដាហ៍', '1 week']].map(([v, k, e]) => ({ value: v, label: L(k, e) })) },
    ...(users.length ? [{ name: 'participant_ids', label: L('អ្នកចូលរួម', 'Participants'), type: 'multi', span: 2, options: users.map((u) => ({ value: u.id, label: `${nm(u, 'full_name')} (${u.username})` })) }] : []),
    { name: 'description', label: L('ការពិពណ៌នា', 'Description'), type: 'textarea', span: 2 },
    { name: 'notify', label: L('ជូនដំណឹងដល់អ្នកចូលរួម', 'Notify participants'), type: 'checkbox', span: 2 },
  ];
  const submit = async (v) => {
    const s = v.all_day ? new Date(`${v.start.slice(0, 10)}T00:00:00+07:00`).toISOString() : fromLocalInput(v.start.length === 10 ? `${v.start}T08:00` : v.start);
    const e = v.all_day ? new Date(new Date(`${v.end.slice(0, 10)}T00:00:00+07:00`).getTime() + 86400_000 - 1000).toISOString() : fromLocalInput(v.end.length === 10 ? `${v.end}T17:00` : v.end);
    const body = clean({ title: v.title, category: v.category, location: v.location, description: v.description, all_day: v.all_day, start_at: s, end_at: e,
      department_id: v.department_id, reminder_minutes: v.reminder_minutes, participant_ids: v.participant_ids, notify: v.notify }, ['department_id', 'reminder_minutes']);
    if (editing) await api.patch(`/events/${initial.id}`, body); else await api.post('/events', body);
    fb.success(editing ? L('បានរក្សាទុកព្រឹត្តិការណ៍', 'Event saved') : L('បានបង្កើតព្រឹត្តិការណ៍', 'Event created'));
    onSaved();
  };
  return <FormDialog title={editing ? L('កែប្រែព្រឹត្តិការណ៍', 'Edit event') : L('ព្រឹត្តិការណ៍ថ្មី', 'New event')} fields={fields} initial={init} onSubmit={submit} onClose={onClose} />;
}
