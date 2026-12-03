import type { Metadata } from 'next';
import Brusha from '../../components/ui/brusha-illustration-studio-hero';

export const metadata: Metadata = {
  title: 'Studio99',
  description: 'Good hair days start here. Cuts, colour and care from a team that loves the craft.',
};

const APP = 'https://app.salon99.studio';
const DASHBOARD = 'https://dashboard.salon99.studio';

// The hero in Studio99's own type: the app's typeface, medium weight and tight tracking (README, design principle 2).
// Budget phones (data-perf="lite") skip the paper texture: it is an SVG filter redrawn as each plant sways.
const TYPE_CSS = `.s99-landing .lm-card { --font-lm-display: var(--s99-font); --font-lm-sans: var(--s99-font); --s99-font: "SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.s99-landing .lm-headline, .s99-landing .lm-brand { font-weight: 500; font-stretch: normal; letter-spacing: -.045em; text-transform: none; }
.s99-landing .lm-headline { line-height: .95; padding-bottom: .1em; }
.s99-landing .lm-description { text-wrap: pretty; }
:root[data-perf="lite"] .s99-landing .lm-piece { filter: none; }
:root[data-perf="lite"] .s99-landing .lm-grain::after { display: none; }`;

/** The public landing page. The Worker serves it as the home page of salon99.studio (worker/index.ts). */
export default function Welcome() {
  return <>
    <style>{TYPE_CSS}</style>
    <Brusha
      className="s99-landing"
      brand="Studio99"
      logo={{ src: '/landing/studio99-wordmark.webp', alt: 'Studio99', width: 885, height: 184, letterEdges: [0, 133, 199, 319, 444, 486, 606, 746, 885] }}
      girl={{ src: '/landing/girl.webp', hoverSrc: '/landing/girl-hover.webp', alt: '', width: 640, height: 721 }}
      copy={{
        headline: ['Good hair days', 'start here'],
        description: ['Cuts, colour and care from a team that loves the craft.', 'On the team? Sign in to start your day.'],
        navCta: { label: 'Staff sign in', href: `${APP}/login/` },
        primaryCta: { label: 'Open the staff app', href: `${APP}/` },
        secondaryCta: { label: 'Owner dashboard', href: `${DASHBOARD}/` },
      }}
    />
  </>;
}
