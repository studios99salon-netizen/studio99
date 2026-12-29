'use client';

import Brusha from '../components/ui/brusha-illustration-studio-hero';
import { accessOf } from '../api';
import { useAuth } from '../auth';
import DeveloperAccess from '../components/DeveloperAccess';
import { GIRL, TYPE_CSS } from './Landing';
// The page underneath is not drawn, so neither are its styles: the curtain brings its own.
import '../generated.css';

// The landing page's scene with one longer headline and only the developer's small way in under it. Sizes follow the scene's own unit
// (--u), so the copy stays clear of the artwork.
const CURTAIN_CSS = `:root:is([data-native], [data-install], [data-developer]) .s99-curtain { visibility: hidden; }
.s99-curtain .lm-headline { font-size: calc(11.5cqw - 1px); }
@media (max-width: 767px) {
  .s99-curtain .lm-headline { display: block; }
  .s99-curtain .lm-headline span { display: inline; }
}
@media (min-width: 768px) {
  .s99-curtain .lm-headline { font-size: calc(6.2 * var(--u) - 1px); }
}
/* The headline reaches over the girl, so her height (~30u) is kept free. */
@media (min-width: 768px) and (orientation: landscape) {
  .s99-curtain .lm-copy { padding-top: calc(2 * var(--u)); padding-bottom: calc(32 * var(--u)); }
}
/* The copy box lets the pointer through to the artwork, so this takes it back. 16px type stops iOS zooming in. */
.s99-developer { pointer-events: auto; width: fit-content; max-width: 100%; margin-top: 16px; font-size: 16px; }
.s99-developer form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.s99-developer input { width: 9em; height: 44px; padding: 0 16px; border: 1px solid rgb(0 0 0 / .25); border-radius: 999px; background: #fff; color: #111; font: inherit; }
.s99-developer-enter { height: 44px; padding: 0 22px; border-radius: 999px; color: #fff; font-weight: 500; cursor: pointer; }
.s99-developer-enter:disabled { opacity: .55; cursor: default; }
.s99-developer-link { min-height: 44px; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.s99-developer [role="alert"] { flex-basis: 100%; }`;

/**
 * What every page of the site shows in a browser while Studio99 is being worked on (AppGate). It is in the page's own
 * HTML, so no loading or sign-in screen comes first. Android apps that load the live site keep it hidden until AppGate
 * replaces it (`data-native`, set in theme-script.ts), as do the iPhone app and the install guide (`data-install`).
 */
export default function Curtain() {
  const { user, logout } = useAuth();
  return <main>
    <style>{TYPE_CSS + CURTAIN_CSS}</style>
    <Brusha
      className="s99-landing s99-curtain"
      brand="Studio99"
      girl={GIRL}
      copy={{
        headline: ['We’re adding new features for you.', 'Until then, have a coffee', 'and check back later.'],
        description: [],
        navCta: accessOf(user) === 'admin' ? { label: 'Sign out', href: '/login/', onClick: () => void logout() } : undefined,
      }}
    >
      <DeveloperAccess />
    </Brusha>
  </main>;
}
