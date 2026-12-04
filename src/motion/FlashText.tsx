'use client';

import { Fragment, useLayoutEffect, useRef } from 'react';
import { attachMotion, type Trigger } from './engine';
import { DUR, EASE, STAGGER } from './tokens';

type Part = string | { text: string; className?: string };

interface Props {
  text: Part | Part[];
  as?: 'h1' | 'h2' | 'h3' | 'p' | 'span';
  className?: string;
  trigger?: Trigger;
  stagger?: number;
  delay?: number;
}

const words = (text: string) => text.split(/\s+/).filter(Boolean);

/**
 * The shared heading reveal: the whole heading fades in once. React renders the text; the engine only tweens opacity.
 */
export default function FlashText({ text, as: Tag = 'span', className, trigger = 'mount', stagger = STAGGER.words, delay = 0 }: Props) {
  const ref = useRef<HTMLElement>(null);
  const parts = (Array.isArray(text) ? text : [text]).map((part) => (typeof part === 'string' ? { text: part } : part));
  const key = parts.map((part) => part.text).join('\n');

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    return attachMotion(el, (tl, node, gsap) => {
      gsap.set(node, { autoAlpha: 0 });
      tl.to(node, { autoAlpha: 1, duration: DUR.base, ease: EASE, clearProps: 'opacity,visibility' });
    }, trigger, delay);
  }, [key, trigger, delay]);

  return <Tag ref={ref as never} className={className} data-motion="">
    {parts.map((part, p) => <Fragment key={p}>
      {p > 0 && ' '}
      <span className={part.className}>{words(part.text).map((word, i) => <Fragment key={i}>{i > 0 && ' '}<span className="flash-word">{word}</span></Fragment>)}</span>
    </Fragment>)}
  </Tag>;
}
