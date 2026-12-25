import { Capacitor } from '@capacitor/core';
import { afterEach, expect, it, vi } from 'vitest';
import { landingFor } from '../src/landing';
import { installSteps } from '../src/install-steps';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([true, false])('routes owners to management and employees to Home (native = %s)', (native) => {
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(native);
  expect(landingFor({ role: 'admin' })).toBe(native ? '/admin/overview' : '/dashboard/');
  expect(landingFor({ role: 'staff', access: 'manager' })).toBe('/');
  expect(landingFor({ role: 'staff' })).toBe('/');
});

it.each([['app', '/admin/overview'], ['browser', '/dashboard/']])('sends the owner on an iPhone (%s) to %s', (mode, home) => {
  vi.stubGlobal('document', { documentElement: { getAttribute: (name) => (name === 'data-ios' ? mode : null) } });
  expect(landingFor({ role: 'admin' })).toBe(home);
  expect(landingFor({ role: 'staff' })).toBe('/');
});

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
it('gives the install steps for the browser in use', () => {
  const titles = (ua) => installSteps(ua).map((step) => step.title);
  expect(titles(`${IPHONE} Version/26.2 Mobile/15E148 Safari/604.1`)[0]).toBe('Tap the three dots, then Share');
  expect(titles(`${IPHONE} Version/18.6 Mobile/15E148 Safari/604.1`)[0]).toBe('Tap Share');
  expect(titles(`${IPHONE} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`)[0]).toBe('Tap Share');
  expect(titles(`${IPHONE} Mobile/15E148 Instagram 400.0`)[0]).toBe('Open this page in Safari');
  expect(installSteps('Mozilla/5.0 (Windows NT 10.0)', false)[0].title).toBe('Open this page on an iPhone');
});
