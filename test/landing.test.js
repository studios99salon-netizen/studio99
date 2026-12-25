import { Capacitor } from '@capacitor/core';
import { afterEach, expect, it, vi } from 'vitest';
import { landingFor } from '../src/landing';
import { describeIphone, installSteps, wrongDeviceSteps } from '../src/install-steps';
import { refusedDevice } from '../worker/iphone-only';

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
  expect(titles(`${IPHONE} Version/27.2 Mobile/15E148 Safari/604.1`).slice(0, 3)).toEqual(['Tap the three lines', 'Tap Share', 'Tap Add to Home Screen']);
  expect(titles(`${IPHONE} Version/26.2 Mobile/15E148 Safari/604.1`).slice(0, 2)).toEqual(['Tap the three dots', 'Tap Share']);
  expect(titles(`${IPHONE} Version/18.6 Mobile/15E148 Safari/604.1`)[0]).toBe('Tap Share');
  expect(titles(`${IPHONE} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`)[0]).toBe('Tap Share');
  expect(titles(`${IPHONE} Mobile/15E148 Instagram 400.0`)[0]).toBe('Open this page in Safari');
});

it('names the iPhones a screen size can be, and never guesses', () => {
  const ua = `${IPHONE} Version/27.0 Mobile/15E148 Safari/604.1`;
  expect(describeIphone(ua, { width: 393, height: 852 })).toBe('iPhone 14 Pro, 15, 15 Pro or 16 · iOS 27');
  expect(describeIphone(ua, { width: 852, height: 393 })).toBe('iPhone 14 Pro, 15, 15 Pro or 16 · iOS 27');
  expect(describeIphone(ua, { width: 375, height: 812 })).toBe('iPhone · iOS 27');
  expect(describeIphone(`${IPHONE} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`, { width: 402, height: 874 })).toBe('iPhone 16 Pro, 17, 17 Pro or 18 Pro');
});

it('keeps the iPhone address to Apple devices', () => {
  const status = (url, ua) => refusedDevice(new Request(url, { headers: { 'User-Agent': ua } }))?.status ?? 'open';
  const ANDROID = 'Mozilla/5.0 (Linux; Android 16; RMX3151)';
  expect(status('https://iphone.salon99.studio/api/auth/login', ANDROID)).toBe(403);
  expect(status('https://iphone.salon99.studio/api/auth/login', IPHONE)).toBe('open');
  expect(status('https://dashboard.salon99.studio/api/auth/login', ANDROID)).toBe('open');
  expect(wrongDeviceSteps(ANDROID).title).toBe('Use an Apple device to open Studio99 here');
});
