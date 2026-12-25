'use client';

import Brusha from '../components/ui/brusha-illustration-studio-hero';

/** The one address for staff, managers and the owner, with one sign-in at /login/. */
const SITE = 'https://dashboard.salon99.studio';

// The hero in Studio99's own type: the app's typeface, medium weight and tight tracking (README, design principle 2).
// The phone headline is sized to fit in wider system fonts too (Android's Roboto is wider than SF Pro).
// Budget phones (data-perf="lite") skip the paper texture: it is an SVG filter redrawn as each plant sways.
export const TYPE_CSS = `.s99-landing .lm-card { --font-lm-display: var(--s99-font); --font-lm-sans: var(--s99-font); --s99-font: "SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.s99-landing .lm-headline, .s99-landing .lm-brand { font-weight: 500; font-stretch: normal; letter-spacing: -.045em; text-transform: none; }
.s99-landing .lm-headline { line-height: .95; padding-bottom: .1em; }
.s99-landing .lm-description { text-wrap: pretty; }
@media (max-width: 767px) and (orientation: portrait) { .s99-landing .lm-headline { font-size: calc(11.5cqw - 1px); text-wrap: balance; overflow-wrap: break-word; } }
:root[data-perf="lite"] .s99-landing .lm-piece { filter: none; }
:root[data-perf="lite"] .s99-landing .lm-grain::after { display: none; }`;

/** The girl on the stone. The dashboard's curtain shows the same scene (dashboard/Curtain.tsx). */
export const GIRL = { src: '/landing/girl.webp', hoverSrc: '/landing/girl-hover.webp', alt: '', width: 640, height: 721 };

/** The public landing page. The Worker serves it as the home page of salon99.studio (worker/index.ts). */
export default function Welcome() {
  return <>
    <style>{TYPE_CSS}</style>
    <Brusha
      className="s99-landing"
      brand="Studio99"
      logo={{ src: '/landing/studio99-wordmark.webp', alt: 'Studio99', width: 923, height: 184, letterEdges: [0, 141, 207, 327, 452, 494, 614, 754, 923] }}
      girl={GIRL}
      copy={{
        headline: ['Good hair days', 'start here'],
        description: ['Cuts, colour and care from a team that loves the craft.', 'On the team? Sign in to start your day.'],
        navCta: { label: 'Sign in', href: `${SITE}/login/` },
        primaryCta: { label: 'Open the staff app', href: `${SITE}/` },
        secondaryCta: { label: 'Owner dashboard', href: `${SITE}/dashboard/` },
      }}
    />
  </>;
}
