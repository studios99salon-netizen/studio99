'use client';

import Link from 'next/link';
import PageHeader from '../components/PageHeader';

export default function Help({ preview = false }: { preview?: boolean }) {
  const base = preview ? '/preview' : '';
  const topics = [
    { title: 'Clocking in and out', body: <>Open <Link href={`${base}/attendance`}>Attendance</Link>, allow location and camera, and stand inside your branch. Face the camera in good light and follow the steps on screen.</> },
    { title: '“You are too far from the branch”', body: <>Your phone’s location puts you outside the branch. Step outside or near a window for a few seconds so the GPS settles, then try again.</> },
    { title: 'Your face is not recognised', body: <>Remove sunglasses or a mask and face a light. If it still fails, ask an admin to reset your face scan, then scan again from Attendance.</> },
    { title: 'Missed a clock-in or clock-out', body: <>File a request from <Link href={`${base}/requests`}>Requests</Link> with the time you started or left. Your manager can add the entry for you.</> },
    { title: 'Updating the app', body: <>When a new version is ready, a blue bar appears at the top. Tap Update. You can also check under Profile, App version.</> },
    { title: 'Forgot your password', body: <>Ask your manager to reset it. A reset signs you out on every device.</> },
    { title: 'A device you don’t recognise', body: <>Go to Profile, <Link href={`${base}/settings/devices`}>Devices</Link>, sign it out, then change your password.</> },
  ];
  return <>
    <PageHeader title="Help" backHref={`${base}/settings`} />
    <p className="page-intro">Answers to common questions.</p>
    <ul className="info-list card">{topics.map((t) => <li key={t.title}><h3>{t.title}</h3><p>{t.body}</p></li>)}</ul>
    <p className="device-footnote">Still stuck? Ask your branch manager or the owner.</p>
  </>;
}
