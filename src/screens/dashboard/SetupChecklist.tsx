'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { ArrowRight, Check } from 'lucide-react';
import type { Site } from '../../api';
import { useTodayAttendance } from '../../attendance-data';
import type { EmployeesResponse } from '../../compensation';
import type { Account } from './People';
import { PaneHeader } from './corbel';
import { monthLabel } from './parts';

const HIDDEN = 'studio99.setup.hidden';
const SHIFT_SEEN = 'studio99.setup.shift';

interface Step { key: string; title: string; detail: string; done: boolean; href: string; action: string; onGo?: () => void }

/**
 * What a new salon still has to do before staff can clock in and be paid, in order, on the owner's Overview.
 * It works each step out from the live data and goes away once everything is done (or the owner hides it).
 */
export default function SetupChecklist({ month }: { month: EmployeesResponse | undefined }) {
  const sites = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const users = useSWR<{ users: Account[] }, Error>('/api/admin/users');
  const faceMode = useTodayAttendance().data?.faceCheck;
  const [hidden, setHidden] = useState(true);
  const [shiftSeen, setShiftSeen] = useState(false);
  useEffect(() => {
    setHidden(localStorage.getItem(HIDDEN) === '1');
    setShiftSeen(localStorage.getItem(SHIFT_SEEN) === '1');
  }, []);

  if (hidden || !sites.data || !users.data || !month) return null;
  const staff = users.data.users.filter((u) => u.active && u.role !== 'admin');
  const branches = sites.data.sites.length;
  const withJob = month.employees.filter((e) => e.active && e.role !== 'admin' && e.jobTitle).length;
  const faces = staff.filter((u) => u.faceEnrolled).length;
  const signedIn = staff.filter((u) => u.devices > 0 || u.lastActiveAt).length;
  const unpaid = month.employees.filter((e) => e.active && e.role !== 'admin' && !e.compensation).length;
  const of = (n: number) => `${n} of ${staff.length}`;

  const steps: Step[] = [
    { key: 'branch', title: 'Add your salon’s location', done: branches > 0, href: '/dashboard/branches/', action: 'Add branch',
      detail: branches ? `${branches} branch${branches === 1 ? '' : 'es'} added. Staff can clock in within each one’s radius.` : 'Staff clock in only when their phone is at a branch. Add each salon with its map pin.' },
    { key: 'shift', title: 'Check shift times and timezone', done: shiftSeen, href: '/dashboard/branches/', action: 'Check shift',
      detail: 'Lateness, half days and overtime are worked out from these.',
      onGo: () => { localStorage.setItem(SHIFT_SEEN, '1'); setShiftSeen(true); } },
    { key: 'people', title: 'Add your employees', done: staff.length > 0, href: '/dashboard/employees/', action: 'Add employees',
      detail: staff.length ? `${staff.length} employee${staff.length === 1 ? '' : 's'} added.` : 'Create a login for each person and give them the starting password in person.' },
    { key: 'details', title: 'Fill in their details', done: staff.length > 0 && withJob === staff.length, href: '/dashboard/employees/', action: 'Open employees',
      detail: staff.length ? `${of(withJob)} have a role. Add joining date, phone and an emergency contact from each profile.` : 'Role, gender, age, joining date, phone, address and emergency contact.' },
    { key: 'pay', title: `Set salaries and targets for ${monthLabel(month.month)}`, done: staff.length > 0 && unpaid === 0, href: '/dashboard/employees/', action: 'Set pay',
      detail: unpaid ? `${unpaid === 1 ? '1 person has' : `${unpaid} people have`} no salary yet. Next month, copy it forward in one click.` : 'Base salary, sales targets with their bonus, and any deductions.' },
    { key: 'face', title: 'Set up face check', done: staff.length > 0 && faces === staff.length, href: '/dashboard/people/', action: 'Open People',
      detail: faceMode === 'basic'
        ? `${of(faces)} scanned. Each person scans their own face before their first clock-in.`
        : `${of(faces)} set up. Check each person in and take their reference photo in People & access.` },
    { key: 'signin', title: 'Get everyone signed in on their phone', done: staff.length > 0 && signedIn === staff.length, href: '/dashboard/people/', action: 'See who',
      detail: `${of(signedIn)} have signed in. They open dashboard.salon99.studio or the Android app and sign in with the username and password you gave them.` },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (left === 0) return null;
  const next = steps.find((s) => !s.done)!;

  return <section className="cb-pane p-5" aria-label="Get your salon ready">
    <PaneHeader title="Get your salon ready">
      <span className="cb-muted text-[13px]">{steps.length - left} of {steps.length} done</span>
      <button type="button" className="cb-link ml-auto text-[13px]" onClick={() => { localStorage.setItem(HIDDEN, '1'); setHidden(true); }}>Hide</button>
    </PaneHeader>
    <ol className="grid gap-1">
      {steps.map((s) => <li key={s.key} className="flex items-start gap-3 rounded-[8px] py-2">
        <span className={`mt-0.5 grid h-5 w-5 flex-none place-items-center rounded-full ${s.done ? 'bg-[var(--cb-up)] text-white' : 'shadow-[inset_0_0_0_1.5px_var(--cb-line-2)]'}`} aria-hidden="true">
          {s.done && <Check size={13} strokeWidth={2.5} />}
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className={`text-[14px] ${s.done ? 'cb-muted' : 'font-medium'}`}>{s.title}<span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span></span>
          <span className="cb-muted text-[12.5px]">{s.detail}</span>
        </span>
        {/* The global `a { color: inherit }` sits outside the layers and would win over .cb-btn-ink's text colour. */}
        {!s.done && <Link href={s.href} onClick={s.onGo} className={s === next ? 'cb-btn cb-btn-ink h-9 flex-none text-[12.5px]' : 'cb-link flex-none text-[12.5px]'}
          style={s === next ? { color: 'var(--cb-on-pill)' } : undefined}>
          {s.action}{s !== next && <ArrowRight size={13} aria-hidden="true" />}
        </Link>}
      </li>)}
    </ol>
  </section>;
}
