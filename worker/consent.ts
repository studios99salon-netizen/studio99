// Onboarding consent and the studio's privacy contact (Digital Personal Data Protection Act, 2023).
//
// Each person's answers live on their user record, so the change journal keeps every earlier answer with when it was
// given: that history is the record of consent the Act asks a Data Fiduciary to be able to show. Saying no to face
// check or location is respected here, on the server: those routes refuse, and a manager adds attendance by hand.
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { TEAM_VERSION, TERMS_VERSION, type PrivacyContact } from '../src/consent';
import { requireCap } from './access';
import { audit } from './audit';
import { requireAuth } from './auth';
import { database, nowSeconds, presentConsent } from './db';
import { jsonBody } from './protect';
import type { AppEnv } from './types';

const CONTACT_KEY = 'privacy_contact';

async function readContact(env: Env): Promise<PrivacyContact | null> {
  const row = await database(env).settings.findOne({ _id: CONTACT_KEY });
  if (!row) return null;
  try { return JSON.parse(row.value) as PrivacyContact; } catch { return null; }
}

const WITHDRAWN = {
  face: 'You turned off face check in Profile → Privacy. Turn it back on to clock in from the app, or ask your manager to add your attendance.',
  location: 'You turned off location in Profile → Privacy. Turn it back on to clock in from the app, or ask your manager to add your attendance.',
} as const;

/** Refuses a route that uses face check or location when the person has said no. Not yet answered is allowed. */
export const requireConsent = (...kinds: ('face' | 'location')[]) => createMiddleware<AppEnv>(async (c, next) => {
  const consent = c.get('user').consent;
  for (const kind of kinds) if (consent[kind] === false) throw new HTTPException(403, { message: WITHDRAWN[kind] });
  await next();
});

export const consent = new Hono<AppEnv>();
consent.use('*', requireAuth);

/** Everything Profile → Privacy shows: your answers and who to contact. */
consent.get('/', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ consent: c.get('user').consent, contact: await readContact(c.env), versions: { terms: TERMS_VERSION, team: TEAM_VERSION } });
});

/**
 * Agree to the terms (send the version you read), and allow or refuse face check and location. Send only what
 * changes. Turning face check off deletes the face scan at once.
 */
consent.put('/', async (c) => {
  const user = c.get('user');
  const body = await jsonBody<{ terms: unknown; team: unknown; face: unknown; location: unknown }>(c);
  const now = nowSeconds();
  const set: Record<string, unknown> = {};
  const said: string[] = [];
  const outdated = () => new HTTPException(409, { message: 'The terms have changed since you opened them. Reload the app to read the new version.' });

  if (body.terms !== undefined) {
    if (body.terms !== TERMS_VERSION) throw outdated();
    Object.assign(set, { 'consent.terms_version': TERMS_VERSION, 'consent.terms_at': now });
    said.push(`agreed to the terms (${TERMS_VERSION})`);
  }
  if (body.team !== undefined) {
    if (user.access === 'staff') throw new HTTPException(400, { message: 'Team responsibilities are for managers and admins' });
    if (body.team !== TEAM_VERSION) throw outdated();
    Object.assign(set, { 'consent.team_version': TEAM_VERSION, 'consent.team_at': now });
    said.push(`agreed to the team responsibilities (${TEAM_VERSION})`);
  }
  for (const kind of ['face', 'location'] as const) {
    const v = body[kind];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') throw new HTTPException(400, { message: `Choose whether to allow ${kind === 'face' ? 'face check' : 'location'}` });
    if (v === user.consent[kind]) continue;
    Object.assign(set, { [`consent.${kind}`]: v, [`consent.${kind}_at`]: now });
    said.push(`${v ? 'allowed' : user.consent[kind] ? 'withdrew' : 'declined'} ${kind === 'face' ? 'face check' : 'location'}`);
  }
  if (!Object.keys(set).length) return c.json({ user });

  const db = database(c.env);
  const dropFace = body.face === false;
  const face = dropFace ? await db.attendance_faces.findOne({ _id: user.id }) : null;
  // A freeze on this person does not hold their consent back: they can withdraw it, and have their face scan deleted,
  // at any time. `set` holds only consent fields, so nothing else about a frozen person can change here.
  await db.batch([
    db.users.updateOne({ _id: user.id }, { $set: set }).despiteFreeze(),
    ...(face ? [db.attendance_faces.deleteOne({ _id: user.id }).despiteFreeze(), db.attendance_liveness.deleteOne({ _id: user.id })] : []),
    audit(db, user, {
      action: 'consent.update', entity: 'user', entityId: user.id,
      summary: `${user.name} ${said.join(', ')}${face ? '; their face scan was deleted' : ''}`,
      before: user.consent, after: set,
    }),
  ]);
  if (face?.photo_key) c.executionCtx.waitUntil(c.env.PHOTOS.delete(face.photo_key).catch(() => {}));

  const updated = await db.users.findOne({ _id: user.id });
  return c.json({ user: { ...user, consent: presentConsent(updated?.consent) } });
});

export const consentAdmin = new Hono<AppEnv>();
consentAdmin.use('*', requireAuth);

const field = (v: unknown, label: string, max: number, required: boolean) => {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  if (required && !s) throw new HTTPException(400, { message: `Enter the ${label}` });
  if (s.length > max) throw new HTTPException(400, { message: `Keep the ${label} under ${max} characters` });
  return s;
};

/** The owner names who answers staff questions and complaints about their data. */
consentAdmin.put('/privacy-contact', requireCap('settings.manage'), async (c) => {
  const user = c.get('user');
  if (user.role !== 'admin') throw new HTTPException(403, { message: 'Admins only' });
  const body = await jsonBody<Record<keyof PrivacyContact, unknown>>(c);
  const contact: PrivacyContact = {
    studio: field(body.studio, 'studio’s name', 120, true),
    name: field(body.name, 'contact’s name', 100, true),
    email: field(body.email, 'email', 254, true).toLowerCase(),
    phone: field(body.phone, 'phone number', 32, false),
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) throw new HTTPException(400, { message: 'Enter a valid email' });
  if (contact.phone && !/^(?=.*\d)[+\d ().-]{3,32}$/.test(contact.phone)) throw new HTTPException(400, { message: 'Enter a valid phone number or leave it blank' });
  const db = database(c.env);
  const before = await readContact(c.env);
  await db.batch([
    db.settings.replaceOne({ _id: CONTACT_KEY }, { value: JSON.stringify(contact) }, { upsert: true }),
    audit(db, user, {
      action: 'privacy.contact', entity: 'settings', summary: `${user.name} set the privacy contact to ${contact.name} (${contact.email})`,
      before, after: contact,
    }),
  ]);
  return c.json({ contact });
});
