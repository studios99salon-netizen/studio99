'use client';

import PageHeader from '../components/PageHeader';

const ITEMS = [
  { title: 'Your account', body: 'Your name, email, phone number if you add one, branch and role.' },
  { title: 'Each clock-in and clock-out', body: 'The time, a selfie, and your phone’s location with its accuracy, used to check you were at your branch. Location is only read while you clock in or out.' },
  { title: 'Your face scan', body: 'A face template (a list of numbers) and the photo from your scan, used to check it is you at each clock-in.' },
  { title: 'Your devices', body: 'For each device you sign in on: its name, the app version, and the approximate city of the network it uses. The network address itself is not kept. A device stays signed in for up to 30 days or until it signs out.' },
  { title: 'Pay and goals', body: 'Salary, targets and goals that an admin records for you.' },
  { title: 'History of changes', body: 'Every sign-in, sign-out and failed sign-in attempt, with the approximate city, and every change to a record: what it was before, what it became, who changed it and when. This lets an admin check and undo mistakes. Passwords, face templates and network addresses are never kept in this history.' },
  { title: 'Who can see it', body: 'You see your own records. Branch managers see the people in their branches, and admins see everyone, including the history of changes.' },
];

export default function Privacy({ preview = false }: { preview?: boolean }) {
  return <>
    <PageHeader title="Privacy" backHref={preview ? '/preview/settings' : '/settings'} />
    <p className="page-intro">What Studio99 Attendance keeps about you, and why.</p>
    <ul className="info-list card">{ITEMS.map((i) => <li key={i.title}><h3>{i.title}</h3><p>{i.body}</p></li>)}</ul>
  </>;
}
