'use client';

import { useEffect, useState } from 'react';
import AttendanceAnimation from './AttendanceAnimation';

// The saved shift is the source of truth. Both punches and subsequent visits
// reconstruct the same badge without storing another picture or biometric data.
export default function ShiftBadge({ id, finished, sample, photo }: {
  id: number; finished: boolean; sample: boolean; photo?: Blob;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const seed = Math.abs(id);
  const variant = seed % 6;
  const hue = Math.floor(seed / 6) * 137.508 % 360;

  useEffect(() => {
    if (!photo?.size || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const src = URL.createObjectURL(photo);
    setUrl(src);
    const release = () => { setUrl(null); URL.revokeObjectURL(src); };
    const timer = window.setTimeout(release, 1650);
    return () => { window.clearTimeout(timer); URL.revokeObjectURL(src); };
  }, [photo]);

  return <div className="shift-badge" role="status">
    <div className="shift-portrait" data-new={photo ? '' : undefined}>
      <div style={{ filter: `hue-rotate(${hue}deg)` }}>
        <AttendanceAnimation key={photo ? 'reveal' : 'still'} fullScreen kind={`saved-${variant}`} staticOnly={!photo} />
      </div>
      {url && <>
        <img className="shift-selfie" src={url} alt="" />
        <svg className="shift-whiskers" viewBox="0 0 200 200" aria-hidden="true">
          <path d="M65 111 Q46 106 28 110 M65 118 Q47 118 31 126 M135 111 Q154 106 172 110 M135 118 Q153 118 169 126"
            stroke="white" strokeWidth="3" strokeLinecap="round" fill="none" />
          <path d="M92 108 Q100 103 108 108 Q107 112 100 116 Q93 112 92 108" fill="#391e32" />
        </svg>
      </>}
    </div>
    <p>{sample ? 'Sample shift' : finished ? 'Check-out saved' : 'Check-in saved'} · {sample ? 'Demo' : `ID #${id}`}</p>
  </div>;
}
