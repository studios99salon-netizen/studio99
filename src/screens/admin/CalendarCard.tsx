'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api } from '../../api';
import type { Settings } from './RulesCard';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
interface Holiday { date: string; name: string }
const dayLabel = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/**
 * The salon's weekly days off and holidays. Nobody is counted absent on them, in the day view, employee profiles
 * and the payroll export; anyone who does come in still has their day recorded.
 */
export default function CalendarCard() {
  const { data, error: loadError, mutate } = useSWR<Settings, Error>('/api/admin/settings');
  const [weeklyOff, setWeeklyOff] = useState<number[] | null>(null);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [draft, setDraft] = useState<Holiday>({ date: '', name: '' });
  const edited = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!data || edited.current) return;
    setWeeklyOff(data.calendar?.weeklyOff ?? []);
    setHolidays(data.calendar?.holidays ?? []);
  }, [data]);
  const touch = () => { edited.current = true; setSaved(false); setError(null); };

  const addHoliday = () => {
    if (!draft.date || !draft.name.trim()) { setError('Pick a date and give the holiday a name.'); return; }
    if (holidays.some((h) => h.date === draft.date)) { setError('That date is already a holiday.'); return; }
    touch();
    setHolidays([...holidays, { date: draft.date, name: draft.name.trim() }].sort((a, b) => a.date.localeCompare(b.date)));
    setDraft({ date: '', name: '' });
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!weeklyOff || busy) return;
    setBusy(true); setError(null); setSaved(false);
    try {
      const next = await api<Settings>('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ calendar: { weeklyOff, holidays } }) });
      edited.current = false;
      await mutate(next, { revalidate: false });
      setSaved(true);
    } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  };

  return <form className="card" onSubmit={save}>
    <h2>Days off and holidays</h2>
    <p className="muted small">On these days nobody is marked absent. Anyone who comes in still has their day recorded.</p>
    {loadError ? <div className="error" role="alert">{loadError.message}<button type="button" className="link" onClick={() => void mutate()}>Try again</button></div>
      : !weeklyOff ? <p className="muted" role="status">Loading…</p>
      : <>
        <fieldset className="db-filters">
          <legend className="db-field-label">Closed every week on</legend>
          {WEEKDAYS.map((d, i) => <button key={d} type="button" className={weeklyOff.includes(i) ? 'active' : ''} aria-pressed={weeklyOff.includes(i)}
            onClick={() => { touch(); setWeeklyOff(weeklyOff.includes(i) ? weeklyOff.filter((x) => x !== i) : [...weeklyOff, i].sort()); }}>{d}</button>)}
        </fieldset>
        <p className="db-field-label">Holidays</p>
        {holidays.length === 0 ? <p className="muted small">No holidays added.</p>
          : <ul className="list holiday-list">{holidays.map((h) => <li key={h.date}>
            <span className="grow"><span>{h.name}</span><span className="muted small"> · {dayLabel(h.date)}</span></span>
            <button type="button" className="link danger" onClick={() => { touch(); setHolidays(holidays.filter((x) => x.date !== h.date)); }} aria-label={`Remove ${h.name}`}>Remove</button>
          </li>)}</ul>}
        <div className="when-fields two">
          <label>Date<input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} /></label>
          <label>Name<input maxLength={60} placeholder="Diwali" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addHoliday(); } }} /></label>
        </div>
        <button type="button" className="btn secondary compact add-target" onClick={addHoliday}>Add holiday</button>
        {error && <p className="error" role="alert">{error}</p>}
        {saved && <p className="notice" role="status">Days off and holidays saved.</p>}
        <button className="btn secondary" disabled={busy}>{busy ? 'Saving…' : 'Save days off'}</button>
      </>}
  </form>;
}
