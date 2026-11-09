'use client';

import { Fragment, useLayoutEffect, useRef } from 'react';
import { attachMotion, cssVar, type Trigger } from './engine';
import { DUR, STAGGER } from './tokens';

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
 * The signature "ignition" heading: each word appears in brand blue, shifts to light blue, then settles into the
 * heading's own colour. Colours come from `--flash-a` and `--flash-b`, so coloured panels can set their own.
 * React renders the word spans itself; the engine only tweens their inline styles.
 */
export default function FlashText({ text, as: Tag = 'span', className, trigger = 'mount', stagger = STAGGER.words, delay = 0 }: Props) {
  const ref = useRef<HTMLElement>(null);
  const parts = (Array.isArray(text) ? text : [text]).map((part) => (typeof part === 'string' ? { text: part } : part));
  const key = parts.map((part) => part.text).join('\n');

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    return attachMotion(el, (tl, node, gsap) => {
      const targets = Array.from(node.querySelectorAll<HTMLElement>('.flash-word'));
      const a = cssVar(node, '--flash-a', '#0780fd');
      const b = cssVar(node, '--flash-b', '#3b9bfc');
      // Read each word's settled colour before overriding it; muted parts keep their own tone.
      const settled = targets.map((word) => getComputedStyle(word).color);
      gsap.set(targets, { autoAlpha: 0, color: a });
      targets.forEach((word, i) => {
        tl.to(word, { autoAlpha: 1, duration: DUR.quick }, i * stagger)
          .to(word, { color: b, duration: DUR.snap })
          .to(word, { color: settled[i], duration: DUR.settle, clearProps: 'color,opacity,visibility' });
      });
    }, trigger, delay);
  }, [key, trigger, stagger, delay]);

  return <Tag ref={ref as never} className={className} data-motion="">
    {parts.map((part, p) => <Fragment key={p}>
      {p > 0 && ' '}
      <span className={part.className}>{words(part.text).map((word, i) => <Fragment key={i}>{i > 0 && ' '}<span className="flash-word">{word}</span></Fragment>)}</span>
    </Fragment>)}
  </Tag>;
}
