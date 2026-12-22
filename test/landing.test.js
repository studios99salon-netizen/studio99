import { Capacitor } from '@capacitor/core';
import { afterEach, expect, it, vi } from 'vitest';
import { landingFor } from '../src/landing';

afterEach(() => { vi.restoreAllMocks(); });

it.each([true, false])('routes only browser owners to the dashboard (native = %s)', (native) => {
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(native);
  expect(landingFor({ role: 'admin' })).toBe(native ? '/attendance/' : '/dashboard/');
  expect(landingFor({ role: 'staff', access: 'manager' })).toBe(native ? '/attendance/' : '/');
  expect(landingFor({ role: 'staff' })).toBe(native ? '/attendance/' : '/');
});
