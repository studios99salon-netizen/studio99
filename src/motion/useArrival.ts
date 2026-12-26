import { useLayoutEffect, useRef } from 'react';
import { EASE } from './tokens';

/** One interruptible transition for a changed page or filtered list. */
export function useArrival(key: string) {
  const ref = useRef<HTMLElement>(null);
  const previous = useRef(key);
  useLayoutEffect(() => {
    if (previous.current === key) return;
    previous.current = key;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = ref.current?.animate?.([{ opacity: 0.78 }, { opacity: 1 }], {
      duration: 190, easing: EASE,
    });
    return () => animation?.cancel();
  }, [key]);
  return ref;
}
