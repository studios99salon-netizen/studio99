'use client';

import { animate, useMotionValue, useTransform } from 'motion/react';
import * as m from 'motion/react-m';
import { useLayoutEffect, useRef, useState } from 'react';
import { FADE, clamp, project, rubberBand, rubberBandInverse, springFromResponse, stretch } from '../motion/physics';
import { useDrag } from '../motion/use-drag';
import { useMotionPreference } from '../motion/use-motion-preference';
import Icon from './Icon';

/** Morphs into a large view: a little bounce, a slightly longer response for the distance travelled. */
const MORPH = springFromResponse(0.45, 0.9);
/** Releases under this much movement are taps, which close the photo. */
const TAP = 6;

type Box = { x: number; y: number; w: number; h: number };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const boxOf = (el: Element): Box => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };

/**
 * A selfie thumbnail that grows into the full photo and drags back down into its tile. One `progress` value
 * (0 on the thumbnail, 1 full view) drives the whole morph, with the drag offset on top, so opening, closing and
 * dragging compose and each can interrupt the others. The photo is the constant: it stays cropped like the thumbnail
 * until it has grown, and the thumbnail hides while the photo is out so the two read as one object.
 */
export default function PhotoMorph({ url, label, from, onClose }: { url: string; label: string; from: HTMLElement; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { reduceMotion, spring } = useMotionPreference();
  const progress = useMotionValue(reduceMotion ? 1 : 0);
  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const fade = useMotionValue(reduceMotion ? 0 : 1);
  const [geometry, setGeometry] = useState<{ thumb: Box; full: Box; screen: { w: number; h: number } } | null>(null);
  const geo = useRef(geometry);
  geo.current = geometry;
  const heading = useRef<'open' | 'closed'>('open');
  const origin = useRef({ x: 0, y: 0 });
  const moved = useRef(0);

  const shrink = () => { const g = geo.current; return g ? clamp(dragY.get() / (g.screen.h * 0.6), 0, 1) : 0; };

  const transform = useTransform(() => {
    const g = geo.current;
    if (!g) return 'none';
    const p = progress.get();
    const { thumb: t, full: f } = g;
    const w = lerp(t.w, f.w, p), h = lerp(t.h, f.h, p);
    const scale = Math.max(w / f.w, h / f.h) * (1 - 0.5 * shrink());
    const dx = lerp(t.x + t.w / 2, f.x + f.w / 2, p) - (f.x + f.w / 2) + dragX.get();
    const dy = lerp(t.y + t.h / 2, f.y + f.h / 2, p) - (f.y + f.h / 2) + dragY.get();
    return `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
  });
  // Cropped to the thumbnail's shape at the start, the whole photo at the end; measured in the photo's own pixels.
  const clipPath = useTransform(() => {
    const g = geo.current;
    if (!g) return 'none';
    const p = progress.get();
    const { thumb: t, full: f } = g;
    const w = lerp(t.w, f.w, p), h = lerp(t.h, f.h, p);
    const cover = Math.max(w / f.w, h / f.h);
    return `inset(${(f.h - h / cover) / 2}px ${(f.w - w / cover) / 2}px round ${lerp(10, 16, p) / cover}px)`;
  });
  const dim = useTransform(() => Math.min(fade.get(), clamp(progress.get(), 0, 1) * (1 - shrink())));
  // Text only once the photo is big enough to read beside it.
  const chrome = useTransform(() => Math.min(fade.get(), clamp((progress.get() - 0.6) / 0.4, 0, 1) * (1 - shrink() * 2)));

  const finish = () => {
    if (heading.current !== 'closed') return; // reopened mid-flight
    from.style.visibility = '';
    onClose();
  };

  const open = (velocity = { x: 0, y: 0 }) => {
    heading.current = 'open';
    if (fade.get() < 1) animate(fade, 1, FADE);
    animate(progress, 1, spring(MORPH));
    animate(dragX, 0, { ...spring(MORPH), velocity: velocity.x });
    animate(dragY, 0, { ...spring(MORPH), velocity: velocity.y });
  };

  const close = (velocity = { x: 0, y: 0 }) => {
    heading.current = 'closed';
    if (reduceMotion) { animate(fade, 0, { ...FADE, onComplete: finish }); return; }
    // The tile may have moved while the photo was open; aim for where it is now.
    setGeometry((g) => g && { ...g, thumb: boxOf(from) });
    animate(progress, 0, { ...spring(MORPH), onComplete: finish });
    animate(dragX, 0, { ...spring(MORPH), velocity: velocity.x });
    animate(dragY, 0, { ...spring(MORPH), velocity: velocity.y });
  };

  useLayoutEffect(() => {
    const element = dialog.current!;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    element.showModal();
    const screen = { w: window.innerWidth, h: window.innerHeight };
    const image = from.querySelector('img');
    const ratio = image && image.naturalWidth ? image.naturalWidth / image.naturalHeight : 3 / 4;
    const room = { w: screen.w - 32, h: screen.h - 160 };
    const w = Math.min(room.w, room.h * ratio), h = w / ratio;
    setGeometry({ thumb: boxOf(from), full: { x: (screen.w - w) / 2, y: (screen.h - h) / 2, w, h }, screen });
    from.style.visibility = 'hidden';
    if (reduceMotion) animate(fade, 1, FADE);
    else animate(progress, 1, spring(MORPH));
    return () => {
      progress.stop(); dragX.stop(); dragY.stop(); fade.stop();
      from.style.visibility = '';
      element.close();
      document.body.style.overflow = previousOverflow;
      if (from.isConnected) from.focus({ preventScroll: true });
    };
    // Opens once per mount; later changes go through refs and springs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const drag = useDrag({
    onStart: () => {
      // Catch it wherever it is, mid-open or mid-close, and carry on from there without a jump.
      progress.stop(); dragX.stop(); dragY.stop(); fade.stop();
      heading.current = 'open';
      const g = geo.current;
      if (!g) return;
      const shownX = dragX.get(), shownY = dragY.get();
      origin.current = {
        x: Math.sign(shownX) * rubberBandInverse(Math.min(Math.abs(shownX), g.screen.w - 1), g.screen.w),
        y: shownY >= 0 ? shownY : -rubberBandInverse(Math.min(-shownY, g.screen.h - 1), g.screen.h),
      };
      moved.current = 0;
      if (fade.get() < 1) animate(fade, 1, FADE);
    },
    onMove: (delta) => {
      const g = geo.current;
      if (!g) return;
      moved.current = Math.max(moved.current, Math.hypot(delta.x, delta.y));
      // Down dismisses, so it's free; up and sideways do nothing, so they resist.
      dragX.set(stretch(origin.current.x + delta.x, g.screen.w));
      const y = origin.current.y + delta.y;
      dragY.set(y > 0 ? y : -rubberBand(-y, g.screen.h));
    },
    onEnd: (velocity) => {
      const g = geo.current;
      if (!g) return;
      if (moved.current < TAP) { close(); return; }
      if (dragY.get() + project(velocity.y) > g.screen.h * 0.25) close(velocity);
      else open(velocity);
    },
  });

  return <dialog ref={dialog} className="photo-morph" aria-label={label} {...drag}
    onCancel={(event) => { event.preventDefault(); close(); }}>
    <m.div className="photo-morph-dim" style={{ opacity: dim }} />
    {geometry && <m.img src={url} alt={label} draggable={false}
      style={{ left: geometry.full.x, top: geometry.full.y, width: geometry.full.w, height: geometry.full.h, transform, clipPath, opacity: fade }} />}
    <m.div className="photo-morph-bar" style={{ opacity: chrome }}>
      <span>{label}</span>
      <button autoFocus className="photo-morph-close" aria-label="Close photo" onPointerDown={(event) => event.stopPropagation()} onClick={() => close()}><Icon name="close" /></button>
    </m.div>
  </dialog>;
}
