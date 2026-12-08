'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, type Rules } from '../../api';
import { ToolAction, ToolPane } from '../dashboard/ToolPage';

type Form = Record<keyof Rules, string>;
const toForm = (r: Rules): Form => ({
  shiftStart: r.shiftStart, shiftEnd: r.shiftEnd, graceMinutes: String(r.graceMinutes),
  halfDayMinutes: String(r.halfDayMinutes / 60), fullDayMinutes: String(r.fullDayMinutes / 60), maxOpenHours: String(r.maxOpenHours),
});

/** Work rules the attendance engine applies everywhere: shift times, grace, day lengths, open-shift limit. */
export default function RulesCard() {
  const { data, error: loadError, mutate } = useSWR<{ timezone: string; rules: Rules }, Error>('/api/admin/settings');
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
      const next = await api<{ timezone: string; rules: Rules }>('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ rules }) });
      edited.current = false;
      await mutate(next, { revalidate: false });
      setForm(toForm(next.rules));
      setSaved(true);
    } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  };

  return <ToolPane title="Attendance rules" i={2} onSubmit={save}>
    <p className="muted small">Used for lateness, half days, overtime and missed check-outs on every screen and export. A shift that ends before it starts runs past midnight.</p>
    {loadError ? <div className="error" role="alert">{loadError.message}<ToolAction type="button" kind="retry" onClick={() => void mutate()}>Try again</ToolAction></div>
      : !form ? <p className="muted" role="status">Loading rules…</p>
      : <>
        <div className="when-fields two"><label>Shift starts<input type="time" required value={form.shiftStart} onChange={set('shiftStart')} /></label><label>Shift ends<input type="time" required value={form.shiftEnd} onChange={set('shiftEnd')} /></label></div>
        <div className="when-fields two"><label>Grace period (min)<input type="number" inputMode="numeric" min={0} max={120} required value={form.graceMinutes} onChange={set('graceMinutes')} /></label><label>Open shift limit (h)<input type="number" inputMode="numeric" min={4} max={24} required value={form.maxOpenHours} onChange={set('maxOpenHours')} /></label></div>
        <div className="when-fields two"><label>Half day from (h)<input type="number" inputMode="decimal" step="0.5" min={0.5} max={24} required value={form.halfDayMinutes} onChange={set('halfDayMinutes')} /></label><label>Full day from (h)<input type="number" inputMode="decimal" step="0.5" min={1} max={24} required value={form.fullDayMinutes} onChange={set('fullDayMinutes')} /></label></div>
        {error && <p className="error" role="alert">{error}</p>}
        {saved && <p className="notice" role="status">Rules saved. They apply to every record straight away.</p>}
        <ToolAction disabled={busy}>{busy ? 'Saving…' : 'Save rules'}</ToolAction>
      </>}
  </ToolPane>;
}
