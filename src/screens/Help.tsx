'use client';

import Link from 'next/link';
import Icon from '../components/Icon';
import PageHeader from '../components/PageHeader';

export default function Help({ preview = false }: { preview?: boolean }) {
  const base = preview ? '/preview' : '';
  const topics = [
    { title: 'Clocking in and out', body: <>Open <Link href={`${base}/attendance`}>Attendance</Link>, allow location and camera, and stand inside your branch. Face the camera in good light and follow the steps on screen.</> },
    { title: 'Location outside the branch', body: <>Your phone’s location puts you outside the branch. Step outside or near a window for a few seconds so the GPS settles, then try again.</> },
    { title: 'Your face is not recognised', body: <>Remove sunglasses or a mask and face a light. If it still fails, ask an admin to reset your face scan, then scan again from Attendance.</> },
    { title: 'Missed a clock-in or clock-out', body: <>File a request from <Link href={`${base}/requests`}>Requests</Link> with the time you started or left. Your manager can add the entry for you.</> },
    { title: 'Updating the app', body: <>When the app offers a new version, tap Update. You can also check under Profile, App version.</> },
    { title: 'Lost your code', body: <>Ask the owner. They can look it up or give you a new one.</> },
    { title: 'A device you don’t recognise', body: <>Go to Profile, <Link href={`${base}/settings/devices`}>Devices</Link>, sign it out, then ask the owner for a new code.</> },
  ];
  return <>
    <PageHeader title="Help" backHref={`${base}/settings`} />
    <p className="page-intro">Get help with your shift or account.</p>
    <div className="help-topics card">{topics.map((topic, i) =>
      <details key={topic.title} open={i === 0}>
        <summary>{topic.title}<Icon name="chevronDown" /></summary>
        <p>{topic.body}</p>
      </details>)}</div>
    <Link className="btn block" href={`${base}/?tour`}>Take the tour</Link>
    <p className="device-footnote">Still stuck? Ask your branch manager or the owner.</p>
  </>;
}
