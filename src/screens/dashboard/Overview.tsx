'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { AnimatePresence } from 'motion/react';
import * as m from 'motion/react-m';
import { ArrowRight, Check, Clock, Download } from 'lucide-react';
import { ApiError, accessOf, apiFetch, type Rules } from '../../api';
import { useAuth } from '../../auth';
import type { EmployeesResponse } from '../../compensation';
import DayStatusTags from '../../components/DayStatusTags';
import { Skeleton } from '../../components/Skeleton';
import { formatClock, formatDuration, formatTime } from '../../format';
import type { DayData } from '../admin/Dashboard';
import {
  Avatar, DUR, Delta, Donut, EXPO, Equaliser, Gauge, Heatmap, KpiTile, Land, MiniBars, MiniRing, MonthBars, Odometer, PaneHeader, Spark, step, type TipRow,
} from './corbel';
import { DashHeader, longDate, monthLabel, percent, quantity, rupees } from './parts';
import { PAYMENT_LABEL, PAYMENT_METHODS, type InvoiceList } from '../../invoices';
import SetupChecklist from './SetupChecklist';

/** GET /api/admin/trends: the history behind the charts. */
interface Trends {
  today: string; timezone: string; rules: Rules; teamSize: number;
  months: { month: string; days: number; late: number; hours: number; people: number }[];
  daily: { date: string; present: number; late: number }[];
  /** Arrival band (early, on time, ≤30 min late, later) × weekday (Mon..Sun), last four weeks. */
  heat: number[][];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const BANDS = ['Early, 15+ min', 'On time', 'Late, up to 30 min', 'Late, 30+ min'];
const BANDS_SHORT = ['Early', 'On time', '≤30m', '30m+'];
const whole = (n: number) => Math.round(n).toLocaleString('en-IN');
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pctText = (v: number) => `${Math.abs(v * 100).toFixed(0)}%`;

function greeting(hour: number) {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function onTimeScore(m: { days: number; late: number } | undefined) {
  return m && m.days > 0 ? Math.round(((m.days - m.late) / m.days) * 100) : null;
}

function scoreNote(score: number | null, m: { days: number; late: number } | undefined): [string, string] {
  if (score === null || !m) return ['No arrivals yet this month', 'The score fills in as people clock in.'];
  const line = `${whole(m.days - m.late)} of ${whole(m.days)} arrivals this month were on time.`;
  if (score >= 90) return ['Right on time', line];
  if (score >= 75) return ['Mostly on time', `${line} A few late starts are pulling it down.`];
  return ['Lateness is creeping up', `${line} Check who is starting late.`];
}

function PaneSkeleton({ className = '', h = 220 }: { className?: string; h?: number }) {
  return <div className={`cb-pane p-5 ${className}`} aria-hidden="true">
    <Skeleton className="sk-line" style={{ width: 140, height: 14 }} />
    <Skeleton className="sk-line" style={{ width: '100%', height: h, marginTop: 18, borderRadius: 8 }} />
  </div>;
}

function ErrorBar({ error, retry }: { error: Error; retry: () => void }) {
  return <div className="cb-pane flex flex-wrap items-center gap-3 px-5 py-4 text-[13.5px]" role="alert">
    <span className="h-2 w-2 flex-none rounded-full bg-[var(--cb-down)]" aria-hidden="true" />
    <span className="min-w-0 flex-1">{error.message}</span>
    <button type="button" className="cb-btn h-9 text-[12.5px]" onClick={retry}>Try again</button>
  </div>;
}

export default function Overview() {
  const { user } = useAuth();
  const isAdmin = accessOf(user) === 'admin';
  const day = useSWR<DayData, Error>('/api/admin/attendance', { refreshInterval: 60_000 });
  const trends = useSWR<Trends, Error>('/api/admin/trends');
  const month = useSWR<EmployeesResponse, Error>(isAdmin ? '/api/admin/employees' : null);
  const sales = useSWR<InvoiceList, Error>(isAdmin && day.data ? `/api/admin/invoices?from=${day.data.date}&to=${day.data.date}` : null, { refreshInterval: 60_000 }).data?.totals;
  const [exporting, setExporting] = useState<'idle' | 'busy' | 'done'>('idle');
  const [exportError, setExportError] = useState<string | null>(null);
  const d = day.data;
  const tr = trends.data;
  const firstName = user?.name.split(/\s+/)[0] ?? '';

  const present = d?.summary?.present ?? d?.present.length ?? 0;
  const late = d?.summary?.late ?? 0;
  const absent = d?.summary?.absent ?? d?.absent.length ?? 0;
  const onLeave = d?.summary?.onLeave ?? d?.onLeave?.length ?? 0;
  const dayOff = d?.summary?.dayOff ?? d?.dayOff?.length ?? 0;
  const notStarted = d?.summary?.notStarted ?? d?.notStarted?.length ?? 0;
  const team = present + absent + onLeave + dayOff + notStarted;
  const started = !d || (d.attendanceStart !== null && (d.attendanceStart === undefined || d.date >= d.attendanceStart));
  const stillIn = d?.present.filter((p) => !p.record.checkedOutAt) ?? [];

  const daily = tr?.daily ?? [];
  const before = daily.slice(0, -1);
  const avgPresent = avg(before.slice(-7).map((x) => x.present));
  const yesterdayLate = before[before.length - 1]?.late ?? 0;
  const year = tr ? Number(tr.today.slice(0, 4)) : new Date().getFullYear();
  const nowIndex = tr ? Number(tr.today.slice(5, 7)) - 1 : new Date().getMonth();
  const cur = tr?.months.slice(12) ?? [];
  const prev = tr?.months.slice(0, 12) ?? [];
  const thisMonth = cur[nowIndex];
  const lastMonth = nowIndex > 0 ? cur[nowIndex - 1] : prev[11];
  const score = onTimeScore(thisMonth);
  const lastScore = onTimeScore(lastMonth);
  const note = scoreNote(score, thisMonth);
  const t = month.data?.totals;
  const leaders = month.data?.employees
    .filter((e) => e.active && e.targetQuantity > 0)
    .sort((a, b) => b.completedQuantity / b.targetQuantity - a.completedQuantity / a.targetQuantity)
    .slice(0, 6) ?? [];

  const doExport = async () => {
    if (!d || exporting === 'busy') return;
    const from = `${d.date.slice(0, 8)}01`;
    setExporting('busy'); setExportError(null);
    try {
      const blob = await (await apiFetch(`/api/admin/export.csv?from=${from}&to=${d.date}`)).blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `attendance-${from}-to-${d.date}.csv`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setExporting('done');
      window.setTimeout(() => setExporting('idle'), 1800);
    } catch (err) { setExportError((err as ApiError).message); setExporting('idle'); }
  };

  const money = (paise: number | undefined) => (paise === undefined ? '—' : rupees(paise));
  const strip: { title: string; items: [string, string][] }[] = [
    { title: 'Total', items: [['Sales', money(sales?.totalPaise)], ['Services', money(sales?.servicesPaise)], ['Products', money(sales?.productsPaise)], ['Bills', sales ? quantity.format(sales.count) : '—']] },
    { title: 'Finance', items: [...PAYMENT_METHODS.map((k): [string, string] => [PAYMENT_LABEL[k], money(sales && (sales.byMethod.find((x) => x.method === k)?.amountPaise ?? 0))]), ['Due', money(sales?.duePaise)]] },
    { title: 'Attendance', items: [['In', whole(present)], ['Late', whole(late)], ['On leave', whole(onLeave)], ['Not in yet', whole(absent)]] },
  ];

  return <div className="flex flex-col gap-4">
    {isAdmin && <section className="dg-strip" aria-label="Today">
      {strip.map((g) => <div key={g.title} className="cb-pane"><h2>{g.title}</h2><dl>{g.items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></div>)}
    </section>}
    <DashHeader eyebrow={d ? longDate(d.date) : 'Today'} title={`${greeting(new Date().getHours())}, ${firstName}`}>
      <div className="inline-flex h-[34px] items-center gap-[7px] rounded-full bg-[var(--cb-glass)] pl-3 pr-[13px] text-[13.5px] font-semibold text-[#121212] shadow-[inset_0_0_0_1px_var(--cb-line)]" title="People clocked in and not yet clocked out">
        <span className="cb-ping relative h-[7px] w-[7px] rounded-full bg-[var(--cb-up)]" aria-hidden="true" />
        <Odometer value={stillIn.length} />
        <span className="sr-only">{stillIn.length} people at work now</span>
        <span className="font-medium" aria-hidden="true">at work now</span>
      </div>
    </DashHeader>

    <m.div className="flex flex-wrap items-center justify-between gap-2.5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO }}>
      <p className="cb-faint flex items-center gap-1.5 text-[12.5px]"><Clock size={15} aria-hidden="true" />
        {d?.rules ? `Shift ${formatClock(d.rules.shiftStart)}–${formatClock(d.rules.shiftEnd)} · ${d.rules.graceMinutes} min grace` : 'Today'}
      </p>
      <div className="flex items-center gap-5 max-sm:w-full max-sm:gap-2">
        <Link className="cb-link max-sm:flex-1 max-sm:justify-center" href="/dashboard/attendance/">Open attendance <ArrowRight size={14} aria-hidden="true" /></Link>
        <button type="button" className="cb-btn cb-btn-ink max-sm:flex-1" onClick={() => void doExport()} disabled={!d || exporting === 'busy'}>
          <m.span key={exporting} initial={{ scale: 0.8 }} animate={{ scale: 1 }} transition={{ duration: DUR.base, ease: EXPO }} className="inline-flex">
            {exporting === 'done' ? <Check size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
          </m.span>
          {exporting === 'busy' ? 'Exporting…' : 'Export month'}
        </button>
      </div>
    </m.div>
    {exportError && <p className="text-[12.5px] font-semibold text-[var(--cb-down)]" role="alert">{exportError}</p>}
    {day.error && <ErrorBar error={day.error} retry={() => void day.mutate()} />}
    {isAdmin && <SetupChecklist month={month.data} />}

    <div className="@container">
      <div className="grid grid-cols-12 gap-4 max-sm:gap-3">
        <section aria-label="Today in figures" data-tour="dash-kpis" className="col-span-12 grid grid-cols-2 gap-4 max-sm:gap-2.5 @[760px]:grid-cols-4">
          <KpiTile i={0} label="In today" tip="People who have clocked in today, including anyone already clocked out." value={present} format={whole}
            foot={tr && avgPresent > 0
              ? <><Delta v={(present - avgPresent) / avgPresent} text={pctText((present - avgPresent) / avgPresent)} /><span className="max-sm:hidden">vs 7-day average</span></>
              : <span>{team ? `${percent(present, team)}% of the team` : 'No one yet'}</span>}
            more={{ href: '/dashboard/attendance/', label: 'See attendance' }}>
            <MiniBars values={daily.length ? daily.slice(-7).map((x, i, a) => (i === a.length - 1 ? present : x.present)) : [0, 0, 0, 0, 0, 0, present]} delay={0.1} />
          </KpiTile>
          <KpiTile i={1} label="Late today" tip={d?.rules ? `Clocked in more than ${d.rules.graceMinutes} minutes after ${formatClock(d.rules.shiftStart)}.` : 'Clocked in after the shift start and grace period.'}
            value={late} format={whole}
            foot={<><Delta v={late - yesterdayLate} good="down" text={String(Math.abs(late - yesterdayLate))} /><span className="max-sm:hidden">vs yesterday</span></>}
            more={{ href: '/dashboard/attendance/', label: 'See who was late' }}>
            <Spark values={daily.length ? daily.slice(-8).map((x, i, a) => (i === a.length - 1 ? late : x.late)) : [0, late]} delay={0.1} />
          </KpiTile>
          {isAdmin
            ? <KpiTile i={2} label="Sales target" tip="This month’s sales targets across everyone, against what has been completed." value={t ? percent(t.completedQuantity, t.targetQuantity) : 0} format={(n) => `${Math.round(n)}%`}
              foot={<span>{t ? `${quantity.format(t.completedQuantity)} of ${quantity.format(t.targetQuantity)} done` : 'Loading…'}</span>}
              more={{ href: '/dashboard/employees/', label: 'Salaries & targets' }}>
              <MiniRing share={t && t.targetQuantity ? Math.min(1, t.completedQuantity / t.targetQuantity) : 0} delay={0.1} />
            </KpiTile>
            : <KpiTile i={2} label="On leave" tip="Approved leave or working from home today." value={onLeave} format={whole}
              foot={<span>{team ? `${percent(onLeave, team)}% of the team` : 'No one'}</span>}>
              <MiniRing share={team ? onLeave / team : 0} delay={0.1} />
            </KpiTile>}
          <KpiTile i={3} label="Not in yet" tip="Working today but not clocked in. Approved leave is not counted." value={absent} format={whole}
            foot={<span>{!started ? 'Attendance hasn’t started yet' : onLeave ? `${onLeave} on leave` : d?.summary?.missedCheckout ? `${d.summary.missedCheckout} missed check-out` : 'Everyone else is in'}</span>}
            more={{ href: '/dashboard/attendance/', label: 'See attendance' }}>
            <Equaliser values={(daily.length ? daily.slice(-10) : Array.from({ length: 10 }, () => ({ present: 0 }))).map((x) => (tr?.teamSize ? Math.min(1, x.present / tr.teamSize) : 0))} delay={0.1} />
          </KpiTile>
        </section>

        {trends.error && <div className="col-span-12"><ErrorBar error={trends.error} retry={() => void trends.mutate()} /></div>}
        {!tr && !trends.error && <>
          <PaneSkeleton className="col-span-12 @[1100px]:col-span-4" h={240} />
          <PaneSkeleton className="col-span-12 @[1100px]:col-span-8" h={240} />
        </>}
        {tr && <>
          <Land i={1} className="cb-pane col-span-12 flex flex-col p-5 max-sm:p-4 @[700px]:grid @[700px]:grid-cols-2 @[700px]:items-center @[700px]:gap-x-6 @[1100px]:col-span-4 @[1100px]:flex" label="Punctuality" tour="dash-punctuality">
            <PaneHeader title="Punctuality" info="Share of this month’s arrivals that were on time, out of 100. The chip compares it with last month." />
            <Gauge score={score ?? 0} delta={score !== null && lastScore !== null ? score - lastScore : null} label="Punctuality" />
            <div className="flex flex-col @[1100px]:contents">
              <AnimatePresence mode="wait" initial={false}>
                <m.div key={note[0]} className="mt-4 grid gap-1" aria-live="polite" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: DUR.fast } }} transition={{ duration: DUR.base, ease: EXPO }}>
                  <h3 className="text-[15px] font-medium tracking-[-0.01em]">{note[0]}</h3>
                  <p className="cb-muted text-[12.5px]">{note[1]}</p>
                </m.div>
              </AnimatePresence>
              <Link href="/dashboard/attendance/" className="cb-link mt-auto self-start pt-2 text-[13px]">
                See today’s arrivals <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </Land>

          <Land i={2} className="cb-pane col-span-12 p-5 max-sm:p-4 @[1100px]:col-span-8" label="Days worked" tour="dash-days">
            <MonthBars title="Days worked" info="Days clocked in across the team, month by month. Months still to come are dashed."
              labels={MONTHS} cur={cur.map((m) => m.days)} prev={prev.map((m) => m.days)} years={[year - 1, year]} nowIndex={nowIndex}
              format={(n) => `${whole(n)} days`} axis={(n) => whole(n)}
              summary={(w) => {
                const days = (w === 'cur' ? cur : prev).reduce((s, m) => s + m.days, 0);
                return w === 'cur' ? `${whole(days)} days so far this year` : `${whole(days)} days in ${year - 1}`;
              }}
              tip={(i, w) => {
                const m = (w === 'cur' ? cur : prev)[i];
                const p = prev[i];
                const rows: TipRow[] = [
                  { label: 'Days worked', value: whole(m?.days ?? 0) },
                  { label: 'Hours', value: whole(m?.hours ?? 0) },
                  { label: 'People', value: whole(m?.people ?? 0) },
                  { label: 'Late', value: m?.days ? `${percent(m.late, m.days)}%` : '—' },
                ];
                if (w === 'cur') {
                  // The running month is compared at its pace so far: days per elapsed day against last year's month.
                  const running = i === nowIndex;
                  const dayOfMonth = tr ? Number(tr.today.slice(8, 10)) : 1;
                  const daysIn = new Date(Date.UTC(year - 1, i + 1, 0)).getUTCDate();
                  const yoy = m && p && p.days > 0 && i <= nowIndex
                    ? (running ? (m.days / dayOfMonth) / (p.days / daysIn) - 1 : (m.days - p.days) / p.days) : null;
                  rows.push({ label: running ? 'Pace vs last year' : 'vs last year', value: yoy === null ? '—' : `${yoy >= 0 ? '+' : '−'}${pctText(yoy)}`, tone: yoy === null ? undefined : yoy >= 0 ? 'up' : 'down' });
                }
                return rows;
              }} />
          </Land>

          <Land i={3} className="cb-pane col-span-12 p-5 max-sm:p-4 @[1100px]:col-span-7" label="Arrivals">
            <Heatmap title="Arrivals by weekday" info={`When people clocked in over the last four weeks, against the ${formatClock(tr.rules.shiftStart)} start and ${tr.rules.graceMinutes} minutes’ grace.`}
              rows={BANDS} rowsShort={BANDS_SHORT} cols={DAYS} data={tr.heat}
              cell={(v, r, c) => [`${v} ${v === 1 ? 'check-in' : 'check-ins'}`, `${DAYS[c]}s, ${BANDS[r]?.toLowerCase()}`]}
              empty="No check-ins in the last four weeks yet." />
          </Land>
        </>}

        <Land i={4} className="cb-pane col-span-12 p-5 max-sm:p-4 @[1100px]:col-span-5" label="Today’s team">
          <Donut title="Today’s team" info="Everyone with a login today, the owner included: on time, late, on approved leave or not in yet. Before attendance starts, people who haven’t clocked in are not started."
            total={team} totalFoot={<span>{team === 1 ? 'person' : 'people'} on the team today</span>}
            parts={[
              { label: 'On time', value: Math.max(0, present - late) },
              { label: 'Late', value: late },
              { label: 'On leave', value: onLeave },
              { label: 'Not in yet', value: absent },
              ...(notStarted ? [{ label: 'Not started', value: notStarted }] : []),
            ]} />
        </Land>

        <Land i={5} className="cb-pane col-span-12 overflow-hidden @[1100px]:col-span-7" label="In today" tour="dash-today">
          <div className="flex items-center gap-2.5 px-5 pt-5 max-sm:px-4">
            <PaneHeader title={`In today · ${d?.present.length ?? 0}`} />
            <Link href="/dashboard/attendance/" className="cb-link -mt-1.5 mb-2 ml-auto text-[13px]">All attendance <ArrowRight size={14} aria-hidden="true" /></Link>
          </div>
          {!d && !day.error && <div className="grid gap-3 px-5 pb-5" aria-hidden="true">{[0, 1, 2].map((i) => <Skeleton key={i} className="sk-line" style={{ width: `${90 - i * 14}%`, height: 14 }} />)}</div>}
          {d && d.present.length === 0 && <p className="cb-muted px-5 pb-5 text-[13.5px] max-sm:px-4">No one has clocked in yet today.</p>}
          {d && d.present.length > 0 && <ul className="m-0 list-none p-0">
            {d.present.map(({ user: p, record }, i) => <m.li key={record.id} className="cb-row flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[var(--cb-line)] px-5 py-3 max-sm:px-4"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO, delay: 0.1 + step(i, 0.02, 10) }}>
              <span className="flex min-w-0 flex-[1_1_180px] items-center gap-2.5 leading-[1.3]">
                <Avatar name={p.name} size={30} />
                <span className="min-w-0"><b className="block truncate font-semibold">{p.name}</b><small className="cb-faint block truncate text-xs">{record.siteName ?? (record.manual ? 'Added by manager' : 'Removed location')}</small></span>
              </span>
              <span className="flex items-center gap-4 text-[13px] tabular-nums">
                <span><span className="cb-faint text-xs">In </span>{formatTime(record.checkedInAt, d.timezone)}</span>
                <span><span className="cb-faint text-xs">Out </span>{record.checkedOutAt ? formatTime(record.checkedOutAt, d.timezone) : '—'}</span>
                <span className="cb-muted w-16 text-xs">{record.checkedOutAt ? formatDuration(record.workMinutes) : 'Still in'}</span>
              </span>
              <span className="flex flex-wrap gap-1.5"><DayStatusTags record={record} compact /></span>
            </m.li>)}
          </ul>}
        </Land>

        <Land i={6} className="cb-pane col-span-12 p-5 max-sm:p-4 @[1100px]:col-span-5" label="Not in yet">
          <PaneHeader title={started ? `Not in yet · ${d?.absent.length ?? 0}` : 'Not in yet'} />
          {d && d.absent.length === 0 && <p className="cb-muted flex flex-wrap items-center gap-x-2 text-[13.5px]">{!started
            ? <><span>Attendance hasn’t started yet, so nobody is counted as not in.</span><Link className="cb-link min-h-9 text-[13px]" href="/dashboard/branches/">Start it in Branches <ArrowRight size={14} aria-hidden="true" /></Link></>
            : d.closed ? `The salon is closed today: ${d.closed}.` : 'Everyone who’s working today has clocked in.'}</p>}
          {d && d.absent.length > 0 && <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {d.absent.map((p) => <li key={p.id} className="flex items-center gap-2 rounded-full bg-[var(--cb-glass-2)] py-1 pl-1 pr-3.5 text-[13px] font-semibold shadow-[inset_0_0_0_1px_var(--cb-line)]"><Avatar name={p.name} size={26} />{p.name}</li>)}
          </ul>}
          {!!d?.onLeave?.length && <>
            <h3 className="cb-muted mb-2.5 mt-5 text-[12.5px] font-semibold">On leave · {d.onLeave.length}</h3>
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {d.onLeave.map((p) => <li key={p.id} className="flex items-center gap-2 rounded-full bg-[var(--cb-well)] py-1 pl-1 pr-3.5 text-[13px] font-semibold"><Avatar name={p.name} size={26} />{p.name}<span className="cb-faint text-xs font-medium">{p.type === 'remote' ? 'From home' : 'Leave'}</span></li>)}
            </ul>
          </>}
        </Land>

        {isAdmin && <Land i={7} className="cb-pane col-span-12 p-5 max-sm:p-4" label="This month’s pay and targets">
          <PaneHeader title={month.data ? monthLabel(month.data.month) : 'This month'} info="Payroll including bonuses, and each person’s progress against their sales target.">
            <Link href="/dashboard/employees/" className="cb-link -my-1 ml-auto text-[13px]">Salaries &amp; targets <ArrowRight size={14} aria-hidden="true" /></Link>
          </PaneHeader>
          {month.error && <ErrorBar error={month.error} retry={() => void month.mutate()} />}
          {!month.data && !month.error && <Skeleton className="sk-line" style={{ width: '100%', height: 80 }} />}
          {t && <div className="grid gap-5 @[900px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <dl className="m-0 grid grid-cols-3 gap-3 @[900px]:grid-cols-1">
              {[
                { label: 'Payroll with bonus', value: t.payrollPaise / 100, f: (n: number) => rupees(n * 100) },
                { label: 'Bonus earned', value: t.bonusPaise / 100, f: (n: number) => rupees(n * 100) },
                { label: 'Sales target', value: percent(t.completedQuantity, t.targetQuantity), f: (n: number) => `${Math.round(n)}%` },
              ].map((s, i) => <m.div key={s.label} className="cb-well grid gap-1 rounded-[var(--cb-radius-sm)] px-4 py-3"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO, delay: step(i) }}>
                <dt className="cb-muted text-[12.5px]">{s.label}</dt>
                <dd className="m-0 text-[26px] font-normal leading-[1.1] tracking-[-0.03em] max-sm:text-[19px]">{s.f(s.value)}</dd>
              </m.div>)}
              {t.withoutPay > 0 && <p className="cb-faint col-span-3 flex flex-wrap items-center gap-x-2 text-[12.5px] @[900px]:col-span-1"><span>{t.withoutPay === 1 ? '1 employee has' : `${t.withoutPay} employees have`} no salary set this month.</span><Link className="cb-link min-h-9 text-[12.5px]" href="/dashboard/employees/">Add it <ArrowRight size={13} aria-hidden="true" /></Link></p>}
            </dl>
            <div className="min-w-0">
              <h3 className="cb-muted mb-2 text-[12.5px] font-semibold">Closest to target</h3>
              {leaders.length === 0 ? <p className="cb-muted text-[13.5px]">No sales targets set this month yet.</p> : <ol className="m-0 grid list-none gap-0 p-0">
                {leaders.map((e, i) => {
                  const share = Math.min(1, e.completedQuantity / e.targetQuantity);
                  return <li key={e.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-t border-[var(--cb-line)] py-2.5 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_120px_minmax(0,160px)]">
                    <span className="flex min-w-0 items-center gap-2.5"><Avatar name={e.name} size={28} /><span className="min-w-0"><b className="block truncate font-semibold">{e.name}</b><small className="cb-faint block truncate text-xs">{e.branch ?? 'No branch'}</small></span></span>
                    <span className="text-right text-[13px] tabular-nums">{quantity.format(e.completedQuantity)} <span className="cb-faint">/ {quantity.format(e.targetQuantity)}</span></span>
                    <span className="col-span-2 flex items-center gap-2.5 sm:col-span-1" role="progressbar" aria-label={`${e.name}: ${e.completedQuantity} of ${e.targetQuantity}`} aria-valuemin={0} aria-valuemax={e.targetQuantity} aria-valuenow={Math.min(e.completedQuantity, e.targetQuantity)}>
                      <span className="cb-well h-2 flex-1 overflow-hidden rounded-full">
                        <m.span className="block h-full origin-left rounded-full" style={{ background: share >= 1 ? 'var(--cb-up)' : 'var(--cb-primary)' }}
                          initial={{ scaleX: 0 }} animate={{ scaleX: share }} transition={{ duration: DUR.draw, ease: EXPO, delay: 0.1 + step(i) }} />
                      </span>
                      <span className="cb-muted w-9 text-right text-xs tabular-nums">{percent(e.completedQuantity, e.targetQuantity)}%</span>
                    </span>
                  </li>;
                })}
              </ol>}
            </div>
          </div>}
        </Land>}
      </div>
    </div>
  </div>;
}
