// What this device is (its name, and on Android the installed app's version), reported to the server when the app
// opens so Profile → Devices can show where an account is signed in and whether each app is up to date.
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { api, getToken } from './api';
import { iosMode } from './phone-app';

/** Native side: android/app/src/main/java/com/studio99/attendance/AppUpdater.java */
export const updater = registerPlugin<{
  /** `device` is missing from builds released before it was added. */
  info(): Promise<{ build: number; version: string; canInstall?: boolean; device?: string; screens?: string }>;
  download(options: { url: string; sha256: string }): Promise<void>;
  install(): Promise<void>;
  /** From 1.45 on, a new APK is downloaded by the browser, and `download` and `install` are gone: Play Protect blocks apps that install apps. */
  openDownload(options: { url: string }): Promise<void>;
  /** From 1.45 on, the app downloads new screens by itself (Screens.java). Older builds reject these three. */
  screensReady(): Promise<void>;
  screensFailed(): Promise<void>;
  applyScreens(): Promise<{ applied: boolean }>;
  addListener(event: 'progress', listener: (e: { percent: number }) => void): Promise<PluginListenerHandle>;
}>('AppUpdater');

/** The Android app from 1.15 on, which can report its version and update itself. */
export const hasUpdater = () => Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('AppUpdater');

/** Asks the update banner to start downloading the newer Android release (Profile → App version). */
export const START_UPDATE_EVENT = 'studio99:start-update';

export type DevicePlatform = 'android' | 'web';
export interface DeviceDetails { name: string; platform: DevicePlatform; version: string | null; build: number | null }
export interface DeviceSession {
  id: string; current: boolean; device: string | null; platform: DevicePlatform | null;
  appVersion: string | null; appBuild: number | null; city: string | null; region: string | null; country: string | null;
  signedInAt: number; lastSeenAt: number | null;
}
export interface LatestRelease { build: number; version: string | null }
export interface DeviceSessions { sessions: DeviceSession[]; latest: LatestRelease }

/** The model in an Android user agent ("RMX3741"), unless Chrome has frozen it to "K". */
function androidModel(ua: string): string | null {
  const model = ua.match(/Android [^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/)?.[1]?.trim();
  return model && model !== 'K' ? model : null;
}

/** Chrome hides the phone model from the user agent but still tells a page that asks. */
async function hintedModel(): Promise<string | null> {
  const hints = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(h: string[]): Promise<{ model?: string }> } }).userAgentData;
  try { return (await hints?.getHighEntropyValues(['model']))?.model?.trim() || null; } catch { return null; }
}

/** "Chrome on Mac", "Safari on iPhone", "Samsung Internet on SM-S911B". */
function describeBrowser(ua: string, model: string | null = null, touchPoints = 0): string {
  const browser = /EdgA?\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
    : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /CriOS\/|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const system = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1) ? 'iPad'
    : /Android/.test(ua) ? model || androidModel(ua) || 'Android'
    : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
    : /Linux/.test(ua) ? 'Linux' : 'a computer';
  return `${browser} on ${system}`;
}

let details: Promise<DeviceDetails> | null = null;

/** This device, worked out once per app start (an app update restarts the app). */
export function deviceDetails(): Promise<DeviceDetails> {
  details ??= (async (): Promise<DeviceDetails> => {
    const ua = navigator.userAgent;
    if (Capacitor.getPlatform() === 'android') {
      const info = hasUpdater() ? await updater.info().catch(() => null) : null;
      const name = info?.device || await hintedModel() || androidModel(ua) || 'Android phone';
      return { name, platform: 'android', version: info?.version ?? null, build: info?.build ?? null };
    }
    if (iosMode() === 'app') return { name: `${/iPhone/.test(ua) ? 'iPhone' : 'iPad'} app`, platform: 'web', version: null, build: null };
    return { name: describeBrowser(ua, await hintedModel(), navigator.maxTouchPoints), platform: 'web', version: null, build: null };
  })();
  return details;
}

const REPORT_EVERY_MS = 15 * 60_000;
let reported: { token: string; at: number } | null = null;
let inFlight: Promise<void> | null = null;

/** Tell the server about this device: on open, then at most every 15 minutes while it is used. */
export function reportDevice(): Promise<void> {
  const token = getToken();
  if (!token) return Promise.resolve();
  if (inFlight) return inFlight;
  if (reported?.token === token && Date.now() - reported.at < REPORT_EVERY_MS) return Promise.resolve();
  inFlight = deviceDetails()
    .then((d) => api('/api/auth/device', { method: 'POST', body: JSON.stringify(d) }))
    .then(() => { reported = { token, at: Date.now() }; })
    .catch(() => { /* offline or signed out: the next open tries again */ })
    .finally(() => { inFlight = null; });
  return inFlight;
}

export type VersionPill = { tone: 'green' | 'accent'; label: string };

/** How a session's app compares with the newest release: a line of text and, when known, a status pill. */
export function versionStatus(s: Pick<DeviceSession, 'platform' | 'appVersion' | 'appBuild'>, latest: LatestRelease): { text: string | null; pill: VersionPill | null } {
  if (s.platform === 'web') return { text: 'Web app, updates on reload', pill: null };
  if (s.platform !== 'android') return { text: null, pill: null };
  const update: VersionPill = { tone: 'accent', label: latest.version ? `Update to ${latest.version}` : 'Update available' };
  // The app only reports a build from 1.15 on; one that reports none is older.
  if (!s.appBuild) return { text: 'Android app, older version', pill: latest.build ? update : null };
  const text = `Android app ${s.appVersion ?? ''}`.trim();
  if (!latest.build) return { text, pill: null };
  return { text, pill: s.appBuild >= latest.build ? { tone: 'green', label: 'Latest' } : update };
}

const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
function countryName(code: string): string {
  try { return regionNames?.of(code) ?? code; } catch { return code; }
}

/** "Bengaluru, Karnataka, India": city, region and country without repeats. */
export function formatPlace(s: Pick<DeviceSession, 'city' | 'region' | 'country'>): string {
  const parts = [s.city, s.region, s.country && countryName(s.country)].filter((p): p is string => !!p);
  return parts.filter((p, i) => parts.indexOf(p) === i).join(', ');
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function formatLastActive(s: Pick<DeviceSession, 'current' | 'lastSeenAt'>, now = Date.now()): string | null {
  if (s.current) return 'Active now';
  if (!s.lastSeenAt) return null;
  const minutes = (now - s.lastSeenAt) / 60_000;
  if (minutes < 5) return 'Active now';
  if (minutes < 60) return `Active ${relative.format(-Math.round(minutes), 'minute')}`;
  if (minutes < 24 * 60) return `Active ${relative.format(-Math.round(minutes / 60), 'hour')}`;
  const days = Math.round(minutes / (24 * 60));
  if (days < 7) return `Active ${relative.format(-days, 'day')}`;
  return `Active ${new Date(s.lastSeenAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}

export const formatSignedIn = (ms: number) =>
  `Signed in ${new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}`;

/** Phones and tablets get a phone icon; browsers on computers a laptop. */
export const isComputer = (s: Pick<DeviceSession, 'platform' | 'device'>) =>
  s.platform === 'web' && /on (Windows|Mac|Chromebook|Linux|a computer)$/.test(s.device ?? '');
