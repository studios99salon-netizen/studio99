'use client';

import { useEffect, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api } from '../../api';
import { todayLocal } from '../../format';
import { DAY_DIVISORS, DEFAULT_PAY_RULES, OVERTIME_RATES, overtimePay, dayPay, type DayDivisor, type PayRules } from '../../pay-rules';
import type { Settings } from './RulesCard';

const longDay = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

/**
 * When attendance starts counting. Until then nobody is marked absent and pay ignores attendance, so the team can
 * try clocking in first. Days before the start read as "not started" everywhere.
 */
export function AttendanceStartCard() {
  const { data, error: loadError, mutate } = useSWR<Settings, Error>('/api/admin/settings');
  const today = data ? new Intl.DateTimeFormat('en-CA', { timeZone: data.timezone }).format(new Date()) : todayLocal();
  const [day, setDay] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const start = data?.attendanceStart ?? null;
  const started = start !== null && start <= today;

  const save = async (next: string | null) => {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const saved = await api<Settings>('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ attendanceStart: next }) });
      await mutate(saved, { revalidate: false });
      setDay('');
      setNotice(next === null ? 'Attendance is marked as not started. Nobody is absent until you start it.' : `Attendance counts from ${longDay(next)}.`);
    } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void save(day || today); };

  return <form className="card" onSubmit={submit}>
    <h2>Attendance start</h2>
    {loadError ? <div className="error" role="alert">{loadError.message}<button type="button" className="link" onClick={() => void mutate()}>Try again</button></div>
      : !data ? <p className="muted" role="status">Loading…</p>
      : <>
        <p className="small">{start === null ? <><span className="pill neutral">Not started</span> Nobody is marked absent, and overtime and absent days don’t touch pay.</>
          : started ? <><span className="pill green">Counting</span> Since {longDay(start)}. Days before it read as “not started”.</>
          : <><span className="pill accent">Starts {longDay(start)}</span> Until then nobody is marked absent.</>}</p>
        <label>{start === null ? 'Start counting from' : 'Change the start day'}
          <input type="date" value={day || start || today} onChange={(e) => { setNotice(null); setDay(e.target.value); }} />
          <span className="small">Clock-ins before this day are kept but not counted towards absences or overtime.</span></label>
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}
        <div className="row wrap">
          <button className="btn secondary" disabled={busy}>{busy ? 'Saving…' : start === null ? 'Start attendance' : 'Save start day'}</button>
          {start !== null && <button type="button" className="link" disabled={busy} onClick={() => void save(null)}>Mark as not started</button>}
        </div>
      </>}
  </form>;
}

type Form = { dayDivisor: string; overtimeRate: string; overtimeMinMinutes: string; deductAbsentDays: boolean };
const toForm = (p: PayRules): Form => ({ dayDivisor: String(p.dayDivisor), overtimeRate: String(p.overtimeRate), overtimeMinMinutes: String(p.overtimeMinMinutes), deductAbsentDays: p.deductAbsentDays });
const fromForm = (f: Form): PayRules => ({
  dayDivisor: (f.dayDivisor === 'month' ? 'month' : Number(f.dayDivisor)) as DayDivisor,
  overtimeRate: Number(f.overtimeRate), overtimeMinMinutes: Math.round(Number(f.overtimeMinMinutes)), deductAbsentDays: f.deductAbsentDays,
});

/** How a day's pay, overtime and absent days are worked out from each person's monthly salary. */
export function PayRulesCard() {
  const { data, error: loadError, mutate } = useSWR<Settings, Error>('/api/admin/settings');
  const [form, setForm] = useState<Form | null>(null);
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (data && !edited) setForm(toForm(data.pay ?? DEFAULT_PAY_RULES)); }, [data, edited]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => { setEdited(true); setSaved(false); setForm((f) => f && { ...f, [key]: value }); };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || busy) return;
    setBusy(true); setError(null); setSaved(false);
    try {
      const next = await api<Settings>('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ pay: fromForm(form) }) });
      await mutate(next, { revalidate: false });
      setEdited(false);
      setSaved(true);
    } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  };

  // A worked example on ₹30,000 a month, so the owner sees what the choices mean before saving.
  const fullDay = data?.rules.fullDayMinutes ?? 480;
  const example = form && (() => {
    const rules = fromForm(form), salary = 3_000_000, month = new Date().toISOString().slice(0, 7);
    return { day: dayPay(salary, month, rules), hour: overtimePay(60, salary, month, fullDay, { ...rules, overtimeRate: 1 }), overtimeHour: overtimePay(60, salary, month, fullDay, rules) };
  })();

  return <form className="card" onSubmit={save}>
    <h2>Pay and overtime</h2>
    <p className="muted small">Worked out from each person’s monthly salary and their attendance, once attendance has started.</p>
    {loadError ? <div className="error" role="alert">{loadError.message}<button type="button" className="link" onClick={() => void mutate()}>Try again</button></div>
      : !form ? <p className="muted" role="status">Loading…</p>
      : <>
        <label>A day’s pay<select value={form.dayDivisor} onChange={(e) => set('dayDivisor', e.target.value)}>
          {DAY_DIVISORS.map((d) => <option key={String(d.value)} value={String(d.value)}>{d.label}</option>)}
        </select></label>
        <div className="when-fields two">
          <label>Overtime pays<select value={form.overtimeRate} onChange={(e) => set('overtimeRate', e.target.value)}>
            {OVERTIME_RATES.map((r) => <option key={r} value={r}>{r === 1 ? 'The same hourly rate' : `${r}× the hourly rate`}</option>)}
          </select></label>
          <label>Overtime counts from (min)<input type="number" inputMode="numeric" min={0} max={240} required value={form.overtimeMinMinutes} onChange={(e) => set('overtimeMinMinutes', e.target.value)} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={form.deductAbsentDays} onChange={(e) => set('deductAbsentDays', e.target.checked)} />
          Take absent days off pay, at a day’s pay each</label>
        {example && <p className="small muted">On ₹30,000 a month: a day is {inr.format(example.day / 100)}, an hour is {inr.format(example.hour / 100)} (a day ÷ {fullDay / 60} h, the full day in Attendance rules), and an hour of overtime is {inr.format(example.overtimeHour / 100)}. Overtime is time worked beyond the shift’s length, on days with at least {form.overtimeMinMinutes || 0} minutes of it.</p>}
        <p className="small muted">Karnataka’s Shops and Establishments Act sets overtime at twice the ordinary rate.</p>
        {error && <p className="error" role="alert">{error}</p>}
        {saved && <p className="notice" role="status">Pay rules saved. Pay for every month now uses them.</p>}
        <button className="btn secondary" disabled={busy}>{busy ? 'Saving…' : 'Save pay rules'}</button>
      </>}
  </form>;
}
