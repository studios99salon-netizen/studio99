'use client';

import { useEffect, useRef, useState } from 'react';
import { photoUrl } from '../api';
import { whenVisible } from '../when-visible';

export default function AttendanceThumbnail({ id, name, checkout = false, onOpen }: { id: number; name: string; checkout?: boolean; onOpen: (url: string, thumbnail: HTMLElement) => void }) {
  const label = checkout ? 'check-out' : 'check-in';
  const target = useRef<HTMLButtonElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!target.current) return;
    setUrl(null);
    const controller = new AbortController();
    let disposed = false;
    let objectUrl: string | null = null;
    const stopObserving = whenVisible(target.current, () => {
      photoUrl(`/api/admin/photo/${id}${checkout ? '?kind=checkout' : ''}`, controller.signal).then((photo) => {
        if (disposed) { URL.revokeObjectURL(photo); return; }
        objectUrl = photo;
        setUrl(photo);
      }).catch(() => {});
    });
    return () => {
      disposed = true;
      stopObserving();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, checkout]);

  return <button ref={target} className={`thumb${url ? '' : ' placeholder'}`} disabled={!url}
    aria-label={`View ${name}’s ${label} photo`} onClick={(event) => url && onOpen(url, event.currentTarget)}>
    {url && <img src={url} alt={`${name}’s ${label} selfie`} width={43} height={48} loading="lazy" decoding="async" onError={() => setUrl(null)} />}
  </button>;
}
