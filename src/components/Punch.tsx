'use client';

import { useEffect, useState } from 'react';
import { photoUrl } from '../api';
import Icon from './Icon';
import PhotoMorph from './PhotoMorph';
import Figure from './ui/Figure';
import { TileIcon, TileRow } from './ui/Tile';

/** Clock-in or clock-out as a card: the selfie, and the time large. It springs in right after it is saved. */
export default function Punch({ kind, time, note, path, photo, justSaved }: {
  kind: 'In' | 'Out';
  /** Already formatted. */
  time: string;
  note?: string;
  path?: string;
  /** The picture just taken, shown without downloading it again. */
  photo?: Blob;
  justSaved: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [opened, setOpened] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!photo?.size && !path) return;
    const controller = new AbortController();
    let shown: string | undefined;
    const show = (next: string) => {
      if (controller.signal.aborted) return URL.revokeObjectURL(next);
      shown = next;
      setUrl(next);
    };
    if (photo?.size) show(URL.createObjectURL(photo));
    else photoUrl(path!, controller.signal).then(show).catch(() => {});
    return () => { controller.abort(); setUrl(null); if (shown) URL.revokeObjectURL(shown); };
  }, [path, photo]);
  const label = `Your clock-${kind.toLowerCase()} selfie`;
  return <div className="tile" data-new={justSaved || undefined}>
    <TileRow title={kind === 'In' ? 'Clocked in' : 'Clocked out'} eyebrow={note} figure={<Figure>{time}</Figure>}
      lead={url ? <button type="button" className="selfie" aria-label={`View ${label.toLowerCase()}`} onClick={(event) => setOpened(event.currentTarget)}><img src={url} alt="" decoding="async" onError={() => setUrl(null)} /></button>
        : <TileIcon><Icon name={justSaved ? 'check' : 'clock'} size={20} /></TileIcon>} />
    {opened && url && <PhotoMorph url={url} label={label} from={opened} onClose={() => setOpened(null)} />}
  </div>;
}
