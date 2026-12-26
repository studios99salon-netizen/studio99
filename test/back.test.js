import { afterEach, expect, it, vi } from 'vitest';
import { androidBack, backTo } from '../src/back';

afterEach(() => { vi.unstubAllGlobals(); });

function screen(paths, dialog, button) {
  const origin = 'https://example.invalid';
  vi.stubGlobal('location', { origin, pathname: paths.at(-1) });
  vi.stubGlobal('window', { navigation: {
    currentEntry: { index: paths.length - 1 },
    entries: () => paths.map(path => ({ url: origin + path })),
  } });
  vi.stubGlobal('document', {
    querySelectorAll: () => dialog ? [dialog] : [],
    querySelector: (selector) => selector === '[data-android-back]' ? button : {},
  });
  const router = { back: vi.fn(), replace: vi.fn() };
  const event = new Event('studio99:back', { cancelable: true });
  androidBack(event, router);
  return { router, event };
}

it('closes only the top dialog even when a page has a back button', () => {
  const dialog = new EventTarget(), cancel = vi.fn(), click = vi.fn();
  dialog.addEventListener('cancel', cancel);
  const { router, event } = screen(['/', '/settings/', '/devices/'], dialog, { click });
  expect(event.defaultPrevented).toBe(true);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(click).not.toHaveBeenCalled();
  expect(router.back).not.toHaveBeenCalled();
});

it('returns one tab or falls back to Home on direct entry', () => {
  expect(screen(['/', '/tasks/', '/settings/']).router.back).toHaveBeenCalledTimes(1);
  expect(screen(['/login/', '/tasks/']).router.replace).toHaveBeenCalledWith('/');
  expect(screen(['/']).event.defaultPrevented).toBe(false);
});

it('consumes a known parent without pushing another copy of the child', () => {
  const router = { back: vi.fn(), replace: vi.fn() };
  screen(['/attendance/', '/history/']);
  backTo('/attendance', router);
  expect(router.back).toHaveBeenCalledTimes(1);
  screen(['/history/']);
  backTo('/attendance', router);
  expect(router.replace).toHaveBeenCalledWith('/attendance');
});
