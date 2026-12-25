import Link from 'next/link';
import type { ReactNode } from 'react';
import { cardToControl } from '../../motion/card-to-control';

/**
 * The app's one card: an optional picture or icon, a small grey line over a name, and a large figure on the right.
 * It is only as tall as what it holds. When a line runs out of room the figure moves under the name, never over it.
 */
export default function Tile({ lead, eyebrow, title, figure, size, href, morph = false, children }: {
  lead?: ReactNode;
  eyebrow?: ReactNode;
  title: ReactNode;
  figure?: ReactNode;
  /** `main` for the one card a screen is about, `slim` for one that has nothing to report. */
  size?: 'main' | 'slim';
  href?: string;
  /** Carries the card into the slide control of the screen it opens. */
  morph?: boolean;
  children?: ReactNode;
}) {
  const className = `tile${size ? ` is-${size}` : ''}`;
  const body = <TileRow lead={lead} eyebrow={eyebrow} title={title} figure={figure} />;
  if (!href) return <div className={className}>{body}{children}</div>;
  return <Link href={href} className={className} onClick={morph ? (event) => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey) cardToControl(event.currentTarget);
  } : undefined}>{body}{children}</Link>;
}

/** The line inside a card, also used as the summary of a card that opens. */
export function TileRow({ lead, eyebrow, title, figure }: { lead?: ReactNode; eyebrow?: ReactNode; title: ReactNode; figure?: ReactNode }) {
  return <span className="tile-row">
    {lead}
    <span className="tile-text">{eyebrow && <span className="tile-eyebrow">{eyebrow}</span>}<strong>{title}</strong></span>
    {figure !== undefined && <span className="tile-figure">{figure}</span>}
  </span>;
}

export const TileIcon = ({ children }: { children: ReactNode }) => <span className="tile-icon" aria-hidden="true">{children}</span>;
