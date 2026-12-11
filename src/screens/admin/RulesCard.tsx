'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, type Rules } from '../../api';
import { formatClock, todayLocal } from '../../format';
import type { PayRules } from '../../pay-rules';

/** GET /api/admin/settings. */
export interface Settings {
  timezone: string; rules: Rules;
  calendar?: { weeklyOff: number[]; holidays: { date: string; name: string }[] };
  /** The first day attendance counts, or null while it has not started. */
  attendanceStart?: string | null;
  pay?: PayRules;
  /** Newest first: the day each set of rules took effect. */
  rulesHistory?: { from: string; rules: Rules }[];
}
const dayLabel = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

type Form = Record<keyof Rules, string>;
const toForm = (r: Rules): Form => ({
  shiftStart: r.shiftStart, shiftEnd: r.shiftEnd, graceMinutes: String(r.graceMinutes),
  halfDayMinutes: String(r.halfDayMinutes / 60), fullDayMinutes: String(r.fullDayMinutes / 60), maxOpenHours: String(r.maxOpenHours),
});

/** Work rules the attendance engine applies everywhere: shift times, grace, day lengths, open-shift limit. */
export default function RulesCard() {
  const { data, error: loadError, mutate } = useSWR<Settings, Error>('/api/admin/settings');
  const today = data ? new Intl.DateTimeFormat('en-CA', { timeZone: data.timezone }).format(new Date()) : todayLocal();
  const [from, setFrom] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const edited = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (data?.rules && !edited.current) setForm(toForm(data.rules)); }, [data]);

  const set = (key: keyof Rules) => (e: { target: { value: string } }) => { edited.current = true; setSaved(false); setForm((f) => f && { ...f, [key]: e.target.value }); };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || busy) return;
    setBusy(true); setError(null); setSaved(false);
    try {
      const rules = {
        shiftStart: form.shiftStart, shiftEnd: form.shiftEnd, graceMinutes: Number(form.graceMinutes),
        halfDayMinutes: Math.round(Number(form.halfDayMinutes) * 60), fullDayMinutes: Math.round(Number(form.fullDayMinutes) * 60), maxOpenHours: Number(form.maxOpenHours),
      };
      const next = await api<Settings>('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ rules, effectiveFrom: from || today }) });
      edited.current = false;
      await mutate(next, { revalidate: false });
      setForm(toForm(next.rules));
      setFrom('');
      setSaved(true);
    } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  };

  return <form className="card" onSubmit={save}>
    <h2>Attendance rules</h2>
    <p className="muted small">Used for lateness, half days, overtime and missed check-outs on every screen and export. A shift that ends before it starts runs past midnight.</p>
    {loadError ? <div className="error" role="alert">{loadError.message}<button type="button" className="link" onClick={() => void mutate()}>Try again</button></div>
      : !form ? <p className="muted" role="status">Loading rules…</p>
      : <>
        <div className="when-fields two"><label>Shift starts<input type="time" required value={form.shiftStart} onChange={set('shiftStart')} /></label><label>Shift ends<input type="time" required value={form.shiftEnd} onChange={set('shiftEnd')} /></label></div>
        <div className="when-fields two"><label>Grace period (min)<input type="number" inputMode="numeric" min={0} max={120} required value={form.graceMinutes} onChange={set('graceMinutes')} /></label><label>Open shift limit (h)<input type="number" inputMode="numeric" min={4} max={24} required value={form.maxOpenHours} onChange={set('maxOpenHours')} /></label></div>
        <div className="when-fields two"><label>Half day from (h)<input type="number" inputMode="decimal" step="0.5" min={0.5} max={24} required value={form.halfDayMinutes} onChange={set('halfDayMinutes')} /></label><label>Full day from (h)<input type="number" inputMode="decimal" step="0.5" min={1} max={24} required value={form.fullDayMinutes} onChange={set('fullDayMinutes')} /></label></div>
        <label>Apply from<input type="date" max={today} value={from || today} onChange={(e) => { edited.current = true; setSaved(false); setFrom(e.target.value); }} />
          <span className="small">Days before this keep the rules they were worked under, so past lateness and overtime don’t change. Pick an earlier day only to fix a mistake.</span></label>
        {error && <p className="error" role="alert">{error}</p>}
        {saved && <p className="notice" role="status">Rules saved. Earlier days keep their old rules.</p>}
        {data?.rulesHistory && data.rulesHistory.length > 1 && <details className="rules-history">
          <summary className="small">Earlier rules</summary>
          <ul className="small muted">{data.rulesHistory.map((p, i) => <li key={p.from}>
            {p.from === '0000-01-01' ? 'From the start' : `From ${dayLabel(p.from)}`}{i === 0 && ' (now)'}: {formatClock(p.rules.shiftStart)}–{formatClock(p.rules.shiftEnd)}, {p.rules.graceMinutes} min grace
          </li>)}</ul>
        </details>}
        <button className="btn secondary" disabled={busy}>{busy ? 'Saving…' : 'Save rules'}</button>
      </>}
  </form>;
}
