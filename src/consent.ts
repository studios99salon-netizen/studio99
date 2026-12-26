// What a person has agreed to, shared by the app and the Worker.
//
// Bump a version when the text it names changes in substance: everyone it applies to is asked to agree again the
// next time they open the app or the dashboard. The texts themselves are in src/legal.ts.

/** Staff terms, privacy notice and studio policies, which everyone agrees to. */
export const TERMS_VERSION = '2026-12';
/** Team responsibilities, which branch managers and admins agree to as well. */
export const TEAM_VERSION = '2026-12';

export interface Consent {
  /** The terms version this person agreed to, or null before they have. */
  terms: string | null;
  termsAt: number | null;
  /** The team responsibilities version, for managers and admins. */
  team: string | null;
  /** Face check at clock-in. null until they choose; false means they said no, and the server refuses face checks. */
  face: boolean | null;
  /** Reading location at clock-in and clock-out. Same meaning as `face`. */
  location: boolean | null;
}

export const NO_CONSENT: Consent = { terms: null, termsAt: null, team: null, face: null, location: null };

/** The privacy contact the owner names in onboarding. Staff see it in Profile → Privacy. */
export interface PrivacyContact { studio: string; name: string; email: string; phone: string }

/** Whether someone must go through onboarding before using the app or dashboard. */
export function needsOnboarding(user: { consent?: Consent; access?: string; role?: string } | null | undefined): boolean {
  if (!user) return false;
  const c = user.consent ?? NO_CONSENT;
  const access = user.access ?? user.role ?? 'staff';
  const team = access !== 'staff';
  return c.terms !== TERMS_VERSION || (team && c.team !== TEAM_VERSION) || (access !== 'admin' && (c.face === null || c.location === null));
}
