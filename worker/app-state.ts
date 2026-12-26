// The owner's app switch as stored in settings, kept apart from the routes so sign-in can read it without a cycle.
import { database } from './db';
import { DEMO_DATABASE } from './demo';
import { isTest } from './test-code';

export type AppMode = 'open' | 'maintenance' | 'blocked';
export interface AppControl { mode: AppMode; message: string; banner: string; updatedAt: number | null; updatedBy: string | null }

export const MODES: AppMode[] = ['open', 'maintenance', 'blocked'];
export const CONTROL_KEY = 'app_control';
const DEFAULT_MESSAGES: Record<Exclude<AppMode, 'open'>, string> = {
  maintenance: 'The app is under maintenance. Please check back soon.',
  blocked: 'Access to this app has been turned off. Please contact your manager.',
};
const OPEN: AppControl = { mode: 'open', message: '', banner: '', updatedAt: null, updatedBy: null };

// Read on every request, so each isolate keeps it briefly; a change reaches every phone within this time.
const TTL_MS = 10_000;
let cached: { control: AppControl; at: number } | null = null;

export async function getControl(env: Env): Promise<AppControl> {
  if (env.MONGODB_DB === DEMO_DATABASE || isTest(env)) return OPEN;
  if (cached && Date.now() - cached.at < TTL_MS) return cached.control;
  const doc = await database(env).settings.findOne({ _id: CONTROL_KEY });
  let control = OPEN;
  try { if (doc) control = { ...OPEN, ...JSON.parse(doc.value) }; } catch { /* a broken value leaves the app open */ }
  if (!MODES.includes(control.mode)) control = OPEN;
  cached = { control, at: Date.now() };
  return control;
}

/** After the owner saves, this isolate serves the new value at once. */
export function rememberControl(control: AppControl) {
  cached = { control, at: Date.now() };
}

/** Tests start each case with the app open. */
export function forgetControl() {
  cached = null;
}

// Android app releases live in R2 under app-releases/ (written by scripts/release-android.mjs), so a release needs no deploy.
export const RELEASES = 'app-releases/';

/** The newest published Android build, or build 0 when none is published (or the manifest cannot be read). */
export async function latestAndroid(env: Env): Promise<{ build: number; version: string | null }> {
  try {
    const manifest = await env.PHOTOS.get(`${RELEASES}android.json`);
    if (!manifest) return { build: 0, version: null };
    const { build, version } = JSON.parse(await manifest.text()) as { build?: unknown; version?: unknown };
    return { build: typeof build === 'number' ? build : 0, version: typeof version === 'string' ? version : null };
  } catch {
    return { build: 0, version: null };
  }
}

/** What people who are not admins see when the app is not open. */
export const closedMessage = (c: AppControl) => (c.mode === 'open' ? '' : c.message.trim() || DEFAULT_MESSAGES[c.mode]);
