'use client';

import Brusha from '../components/ui/brusha-illustration-studio-hero';
import Countdown from '../components/Countdown';
import { accessOf } from '../api';
import { useAuth } from '../auth';
import { GIRL, TYPE_CSS } from './Landing';
// The page underneath is not drawn, so neither are its styles: the curtain brings its own.
import '../generated.css';

/** When the work should be finished. Change this one line to move the date and the countdown. */
const DONE_BY = '2026-12-28T10:00:00+05:30';

const UNTIL = Date.parse(DONE_BY);
const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(UNTIL);

// The landing page's scene with a longer headline and the countdown where its buttons were. Sizes follow the scene's
// own unit (--u), so the copy stays clear of the artwork. The figures move by transform and opacity only.
const CURTAIN_CSS = `:root:is([data-native], [data-install], [data-sandbox]) .s99-curtain { visibility: hidden; }
.s99-curtain .lm-headline { font-size: calc(11.5cqw - 1px); }
.s99-curtain .ct-caption { margin: 24px 0 0; font-size: .9375rem; font-weight: 500; color: var(--color-lm-ink); }
.ct { display: flex; gap: clamp(14px, 4.6cqw, 26px); margin-top: 10px; color: var(--color-lm-ink); }
.ct-part { display: grid; justify-items: start; gap: 4px; }
.ct-figure { display: flex; font-size: clamp(40px, 13.4cqw, 68px); font-weight: 500; line-height: 1.12; letter-spacing: 0; font-variant-numeric: tabular-nums; }
.ct-unit { font-size: .8125rem; line-height: 1.3; color: var(--color-lm-body); }
.ct-digit { display: grid; overflow: hidden; -webkit-mask-image: linear-gradient(transparent, #000 16%, #000 84%, transparent); mask-image: linear-gradient(transparent, #000 16%, #000 84%, transparent); }
.ct-digit > span { grid-area: 1 / 1; text-align: center; }
.ct-in { animation: ct-in .56s cubic-bezier(.16, 1, .3, 1) .07s both; }
.ct-out { animation: ct-out .2s cubic-bezier(.3, 0, .8, .6) both; }
.ct-part { opacity: 0; }
.ct[data-ready] .ct-part { opacity: 1; animation: ct-arrive .6s cubic-bezier(.16, 1, .3, 1) backwards; }
.ct[data-ready] .ct-part:nth-child(2) { animation-delay: .06s; }
.ct[data-ready] .ct-part:nth-child(3) { animation-delay: .12s; }
.ct[data-ready] .ct-part:nth-child(4) { animation-delay: .18s; }
@keyframes ct-in { from { opacity: 0; transform: translateY(-80%) scale(.86); } }
@keyframes ct-out { to { opacity: 0; transform: translateY(70%) scale(.86); } }
@keyframes ct-arrive { from { opacity: 0; transform: translateY(8px); } }
@media (max-width: 767px) {
  .s99-curtain .lm-headline { display: block; }
  .s99-curtain .lm-headline span { display: inline; }
}
@media (min-width: 768px) {
  .s99-curtain .lm-headline { font-size: calc(7.8 * var(--u) - 1px); }
  .s99-curtain .ct-caption { margin-top: calc(1.7 * var(--u)); padding-left: calc(.15 * var(--u)); font-size: clamp(14px, calc(1.1 * var(--u)), 18px); }
  .ct { gap: calc(2 * var(--u)); margin-top: calc(.5 * var(--u)); padding-left: calc(.15 * var(--u)); }
  .ct-figure { font-size: max(40px, calc(4.6 * var(--u))); }
  .ct-unit { font-size: clamp(13px, calc(1 * var(--u)), 17px); }
}
@media (prefers-reduced-motion: reduce) {
  .ct-in, .ct[data-ready] .ct-part { animation: none; }
  .ct-out { display: none; }
}`;

/**
 * What every page of the site shows in a browser while Studio99 is being worked on (AppGate). It is in the page's own
 * HTML, so no loading or sign-in screen comes first. Android apps that load the live site keep it hidden until AppGate
 * replaces it (`data-native`, set in theme-script.ts), as do the iPhone app and the install guide (`data-install`).
 */
export default function Curtain() {
  const { user, logout } = useAuth();
  const caption = `Estimated completion: ${DAY}`;
  return <main>
    <style>{TYPE_CSS + CURTAIN_CSS}</style>
    <Brusha
      className="s99-landing s99-curtain"
      brand="Studio99"
      girl={GIRL}
      copy={{
        headline: ['Stay calm, your work', 'is in progress'],
        description: ['Studio99 is getting a lot of work.', 'Clocking in works as usual in the app.'],
        navCta: accessOf(user) === 'admin' ? { label: 'Sign out', href: '/login/', onClick: () => void logout() } : undefined,
      }}
    >
      <p className="ct-caption">{caption}</p>
      <Countdown until={UNTIL} label={caption} />
    </Brusha>
  </main>;
}
