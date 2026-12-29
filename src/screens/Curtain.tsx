'use client';

import Brusha from '../components/ui/brusha-illustration-studio-hero';
import { accessOf } from '../api';
import { useAuth } from '../auth';
import { GIRL, TYPE_CSS } from './Landing';
// The page underneath is not drawn, so neither are its styles: the curtain brings its own.
import '../generated.css';

// The landing page's scene with a longer headline, larger text under it and no buttons. Sizes follow the scene's own unit (--u), so the copy
// stays clear of the artwork.
const CURTAIN_CSS = `:root:is([data-native], [data-install]) .s99-curtain { visibility: hidden; }
.s99-curtain .lm-headline { font-size: calc(11.5cqw - 1px); }
.s99-curtain .lm-description { font-size: clamp(22px, 6.2cqw, 34px); line-height: 1.25; letter-spacing: -.02em; color: var(--color-lm-ink); }
@media (max-width: 767px) {
  .s99-curtain .lm-headline { display: block; }
  .s99-curtain .lm-headline span { display: inline; }
}
@media (min-width: 768px) {
  .s99-curtain .lm-headline { font-size: calc(7.8 * var(--u) - 1px); }
  .s99-curtain .lm-description { font-size: max(20px, calc(2.9 * var(--u))); }
}
/* The larger text reaches over the girl, so her height (~30u) is kept free. */
@media (min-width: 768px) and (orientation: landscape) {
  .s99-curtain .lm-copy { padding-top: calc(2 * var(--u)); padding-bottom: calc(32 * var(--u)); }
}`;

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
        headline: ['Stay calm, your work', 'is in progress'],
        description: ['We’re adding new features for you.', 'Until then, have a coffee and check back later.'],
        navCta: accessOf(user) === 'admin' ? { label: 'Sign out', href: '/login/', onClick: () => void logout() } : undefined,
      }}
    />
  </main>;
}
