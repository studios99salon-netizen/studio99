import type { Metadata } from 'next';
import Brusha from '../../components/ui/brusha-illustration-studio-hero';

export const metadata: Metadata = {
  title: 'Studio99',
  description: 'Studio99 salon. Staff sign in to the attendance app here.',
};

const APP = 'https://app.salon99.studio';
const DASHBOARD = 'https://dashboard.salon99.studio';

// The hero in Studio99's own type: the app's typeface, medium weight and tight tracking (README, design principle 2).
const TYPE_CSS = `.s99-landing .lm-card { --font-lm-display: var(--s99-font); --font-lm-sans: var(--s99-font); --s99-font: "SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.s99-landing .lm-headline, .s99-landing .lm-brand { font-weight: 500; font-stretch: normal; letter-spacing: -.045em; text-transform: none; }
.s99-landing .lm-headline { line-height: .95; }`;

/** The public landing page. The Worker serves it as the home page of salon99.studio (worker/index.ts). */
export default function Welcome() {
  return <>
    <style>{TYPE_CSS}</style>
    <Brusha
      className="s99-landing"
      brand="Studio99"
      girl={{ src: '/landing/girl.webp', hoverSrc: '/landing/girl-hover.webp', alt: '', width: 640, height: 721 }}
      copy={{
        headline: ['Studio99', 'Salon'],
        description: ['Good hair days, made by a team that loves the craft.', 'Studio99 staff can sign in here to start their day.'],
        navCta: { label: 'Staff sign in', href: `${APP}/login/` },
        primaryCta: { label: 'Open the staff app', href: `${APP}/` },
        secondaryCta: { label: 'Owner dashboard', href: `${DASHBOARD}/` },
      }}
    />
  </>;
}
