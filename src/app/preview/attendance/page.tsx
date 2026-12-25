'use client';

import { useState, useSyncExternalStore } from 'react';
import { isSandboxSite } from '../../../phone-app';
import { previewUser } from '../../../reference-data';
import CheckIn, { type DemoMemory } from '../../../screens/CheckIn';

const memory: DemoMemory = { face: [], record: null };
const noChanges = () => () => {};

/** Sample attendance. In the iPhone sandbox it clocks in with the phone's real camera and location, as staff do. */
export default function AttendancePreview() {
  const sandbox = useSyncExternalStore(noChanges, isSandboxSite, () => false);
  const [round, setRound] = useState(0);
  if (!sandbox) return <CheckIn preview />;
  return <CheckIn key={round} demo={{ name: previewUser.name, start: '10:00', end: '19:00', memory, endDemo: () => {
    Object.assign(memory, { face: [], record: null });
    setRound((n) => n + 1);
  } }} />;
}
