'use client';

import { useEffect } from 'react';

/** Fields that open the on-screen keyboard (pickers like select, date and checkboxes don't). */
const TYPING = 'textarea, [contenteditable=""], [contenteditable="true"], input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=reset], [type=file], [type=color], [type=date], [type=time], [type=month], [type=hidden])';

/**
 * Marks <html data-keyboard> while someone types on a touch screen, so the floating dock can step aside instead of
 * riding up on the keyboard and covering the field. Focus is the signal rather than viewport height: Android
 * WebViews shrink the viewport for the keyboard, iOS doesn't, and both focus the field first.
 */
export function useKeyboard() {
  useEffect(() => {
    const root = document.documentElement;
    const touch = window.matchMedia('(pointer: coarse)');
    const update = () => {
      const el = document.activeElement;
      const typing = touch.matches && el instanceof HTMLElement && el.matches(TYPING) && !(el as HTMLInputElement).readOnly;
      root.toggleAttribute('data-keyboard', typing);
    };
    // focusout fires before the next field's focusin; wait a frame so moving between fields doesn't flicker the dock.
    let frame = 0;
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', later);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', later);
      root.removeAttribute('data-keyboard');
    };
  }, []);
}
