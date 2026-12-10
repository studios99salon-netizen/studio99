'use client';

import { useEffect } from 'react';
import { keyboardViewport } from './keyboard-viewport';

/** Fields that open the on-screen keyboard (pickers like select, date and checkboxes don't). */
const TYPING = 'textarea, [contenteditable=""], [contenteditable="true"], input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=reset], [type=file], [type=color], [type=date], [type=time], [type=month], [type=hidden])';

/**
 * Moves the dock aside when the on-screen keyboard shrinks the viewport. Android Back restores the viewport
 * without blurring the field.
 */
export function useKeyboard() {
  useEffect(() => {
    const root = document.documentElement;
    const touch = window.matchMedia('(pointer: coarse)');
    const visual = window.visualViewport;
    const viewport = () => ({
      width: window.innerWidth,
      height: visual ? visual.height * visual.scale : window.innerHeight,
      screenHeight: window.screen.height,
    });
    let resting = viewport();
    const update = () => {
      const el = document.activeElement;
      const typing = touch.matches && el instanceof HTMLElement && el.matches(TYPING) && !(el as HTMLInputElement).readOnly;
      const state = keyboardViewport(resting, viewport(), typing);
      resting = state.resting;
      root.toggleAttribute('data-keyboard', state.open);
    };
    // focusout fires before the next field's focusin; wait a frame so moving between fields doesn't flicker the dock.
    let frame = 0;
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', later);
    window.addEventListener('resize', later);
    visual?.addEventListener('resize', later);
    update();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', later);
      window.removeEventListener('resize', later);
      visual?.removeEventListener('resize', later);
      root.removeAttribute('data-keyboard');
    };
  }, []);
}
