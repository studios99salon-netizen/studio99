'use client';

import { Fragment, useLayoutEffect, useRef } from 'react';
import { reveal, type Trigger } from './engine';
import { DUR } from './tokens';

type Part = string | { text: string; className?: string };

interface Props {
  text: Part | Part[];
  as?: 'h1' | 'h2' | 'h3' | 'p' | 'span';
  className?: string;
  trigger?: Trigger;
  delay?: number;
}

/**
 * The shared heading reveal: the whole heading fades in once. React renders the text; the engine only tweens opacity.
 */
export default function FlashText({ text, as: Tag = 'span', className, trigger = 'mount', delay = 0 }: Props) {
  const ref = useRef<HTMLElement>(null);
  const parts = (Array.isArray(text) ? text : [text]).map((part) => (typeof part === 'string' ? { text: part } : part));
  const key = parts.map((part) => part.text).join('\n');

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    return reveal(el, [el], { duration: DUR.base, delay }, trigger);
  }, [key, trigger, delay]);

  return <Tag ref={ref as never} className={className} data-motion="">
    {parts.map((part, p) => <Fragment key={p}>{p > 0 && ' '}<span className={part.className}>{part.text}</span></Fragment>)}
  </Tag>;
}
