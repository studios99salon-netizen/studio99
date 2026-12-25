import { Capacitor } from '@capacitor/core';
import { afterEach, expect, it, vi } from 'vitest';
import { landingFor } from '../src/landing';

afterEach(() => { vi.restoreAllMocks(); });

it.each([true, false])('routes owners to management and employees to Home (native = %s)', (native) => {
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(native);
  expect(landingFor({ role: 'admin' })).toBe(native ? '/admin/employees' : '/dashboard/');
  expect(landingFor({ role: 'staff', access: 'manager' })).toBe('/');
  expect(landingFor({ role: 'staff' })).toBe('/');
});
