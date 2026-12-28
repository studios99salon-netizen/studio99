// The documents people agree to in onboarding and can reread in Profile → Privacy.
//
// Written for a salon in India: the Digital Personal Data Protection Act, 2023 (DPDP Act), the Code on Wages, 2019,
// the state Shops and Establishments Acts and the POSH Act, 2013. They describe what this app actually does; if the
// app changes what it collects, change the text here and bump the version in src/consent.ts.
// Have them read by a lawyer before relying on them.
import type { PrivacyContact } from './consent';
import type { Rules } from './api';

export type LegalDoc = 'terms' | 'privacy' | 'policies' | 'team';

export interface LegalContext {
  contact: PrivacyContact | null;
  /** Today's shift rules, when known (Studio policies quotes them). */
  rules?: Rules | null;
}

export interface LegalText { title: string; intro: string; sections: { heading: string; body: string[] }[] }

const studioName = (ctx: LegalContext) => ctx.contact?.studio.trim() || 'Studio99';

const contactLine = (ctx: LegalContext) => {
  const c = ctx.contact;
  if (!c?.email) return 'the studio owner (they will add a named contact in the app soon)';
  return `${c.name || 'the privacy contact'} at ${c.email}${c.phone ? ` or ${c.phone}` : ''}`;
};

const hours = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} hours`;
};

const time12 = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''} ${suffix}`;
};

export const LEGAL_TITLES: Record<LegalDoc, string> = {
  terms: 'Staff terms',
  privacy: 'Privacy notice',
  policies: 'Studio policies',
  team: 'Team responsibilities',
};

export function legalText(doc: LegalDoc, ctx: LegalContext): LegalText {
  const studio = studioName(ctx);
  const contact = contactLine(ctx);
  switch (doc) {
    case 'privacy': return {
      title: LEGAL_TITLES.privacy,
      intro: `${studio} decides how your personal data in Studio99 is used. Under the Digital Personal Data Protection Act, 2023, that makes the studio the Data Fiduciary and you the Data Principal. This notice says what is kept, why, and what you can do about it.`,
      sections: [
        { heading: 'What is kept, and why', body: [
          'Your account: name, email, phone if you add one, date of birth if an admin adds it, branch and role. To run your employment and sign you in.',
          'Each clock-in and clock-out: the time, a selfie, and your phone’s location with its accuracy. To record your working hours and check you were at your branch.',
          'Your face scan: a face template (a list of numbers, refreshed from your clock-ins) and the photo from your scan, only if you allow face check. To confirm it is you at each clock-in, so no one can clock in for you.',
          'Pay, targets, goals, leave requests and tasks. To pay your salary and incentives and plan work.',
          'Your devices and sign-ins: device name, app version and the approximate city of the network. The network address itself is not kept. To keep your account safe.',
          'A history of changes: every change to your records, with what it was before, what it became, who made it and when. So mistakes can be checked and undone. Passwords and face templates are never copied into it.',
        ] },
        { heading: 'On what basis', body: [
          'Attendance, pay and your account are part of your employment. The Act allows an employer to process them for employment purposes (section 7(i)) without asking each time.',
          'Face check and location are used only if you agree, and you can say no. If you do, your manager records your attendance by hand instead, and nothing else changes for you.',
        ] },
        { heading: 'Location is read only when you clock in or out', body: [
          'The app never tracks you in the background or outside working time. Location is read for a few seconds while the Attendance screen is clocking you in or out.',
        ] },
        { heading: 'Who can see it', body: [
          'You see your own records. Branch managers see the people in their branches. Admins see everyone, including the history of changes.',
          'Your data is never sold or used for advertising. It is stored with the studio’s service providers, Cloudflare (app and photos) and Neon (database, in Singapore), who process it only for the studio. It is shared with others only when the law requires, for example with labour, tax or police authorities.',
        ] },
        { heading: 'How long it is kept', body: [
          'Your face scan is kept only while face check is on. Turn it off in Profile → Privacy and it is deleted at once.',
          'Attendance, pay and leave records are kept while you work here and afterwards for as long as labour and tax laws require employers to keep them. Other data is deleted when it is no longer needed for the reason it was collected.',
        ] },
        { heading: 'Your rights', body: [
          'See a summary of your data and who it was shared with (section 11). Most of it is already in the app: your hours, requests, pay and devices.',
          'Have it corrected, completed or updated (section 12). Edit your name and phone in Profile; for anything else, file a request or write to the privacy contact.',
          'Have it erased when it is no longer needed and no law requires keeping it (section 12).',
          'Withdraw your consent to face check or location at any time, as easily as you gave it, in Profile → Privacy (section 6). Anything done before you withdrew stays valid.',
          'Nominate someone to use these rights for you if you die or cannot act yourself (section 14).',
        ] },
        { heading: 'Questions and complaints', body: [
          `Write to ${contact}. The studio will reply within 30 days.`,
          'If you are not satisfied with the answer, you can complain to the Data Protection Board of India.',
          'You can ask for this notice in English or any language listed in the Eighth Schedule to the Constitution.',
        ] },
      ],
    };
    case 'terms': return {
      title: LEGAL_TITLES.terms,
      intro: `These terms are for everyone who uses Studio99 at ${studio}. They sit alongside your appointment letter or employment contract and do not replace it. Where they differ, your contract and Indian labour law come first.`,
      sections: [
        { heading: 'Your account', body: [
          'Your account is yours alone. Keep your code or password to yourself and sign out of phones that are not yours.',
          'If you lose your phone or see a device you don’t recognise, sign it out in Profile → Devices, and tell the owner so they can replace your code.',
          'You must be 18 or older to use the app yourself. If you are under 18, the studio needs verifiable consent from your parent or guardian first.',
        ] },
        { heading: 'Clocking in honestly', body: [
          'Clock in and out only for yourself, only when you are at your branch and actually starting or finishing work.',
          'Never clock in for someone else, ask someone to clock in for you, or try to fool the location or face check with photos, videos, masks, location-changing apps or another person. The studio treats this as misconduct under its standing orders and your contract.',
        ] },
        { heading: 'Your records', body: [
          'The times recorded here are used to work out your attendance, salary and incentives.',
          'If a record is wrong or you missed a clock-in, file a request in the app. Managers can correct it only with a reason, and every correction is kept in the history with their name.',
        ] },
        { heading: 'The app itself', body: [
          'The studio may pause the app for maintenance or update it. If you cannot clock in because the app is down, tell your manager, who will add your attendance by hand.',
          'The studio may change these terms. If it does, the app asks you to read and agree to them again before you continue.',
        ] },
      ],
    };
    case 'policies': {
      const r = ctx.rules;
      return {
        title: LEGAL_TITLES.policies,
        intro: `How working time, leave and conduct work at ${studio}. Your appointment letter and the Shops and Establishments Act of your state set the details; this is the summary.`,
        sections: [
          { heading: 'Working hours', body: r ? [
            `Your shift runs from ${time12(r.shiftStart)} to ${time12(r.shiftEnd)}. Clocking in more than ${r.graceMinutes} minutes after the start counts as late.`,
            `A day of ${hours(r.fullDayMinutes)} or more is a full day; ${hours(r.halfDayMinutes)} or more is a half day.`,
            'You get at least one weekly day off and a rest break in long shifts, as your state’s Shops and Establishments Act requires.',
          ] : [
            'Your shift times, grace period and full-day and half-day hours are set by the studio and shown on the Attendance screen.',
            'You get at least one weekly day off and a rest break in long shifts, as your state’s Shops and Establishments Act requires.',
          ] },
          { heading: 'Overtime', body: [
            'Work beyond your daily or weekly hours is overtime. It needs your manager’s approval and is paid at no less than twice your ordinary rate, as the Code on Wages, 2019 requires.',
          ] },
          { heading: 'Pay', body: [
            'Monthly salary is paid by the 7th of the following month. Targets and bonuses for the month are shown in Profile.',
            'Pay is equal for the same work, whatever your gender.',
          ] },
          { heading: 'Leave and work from home', body: [
            'Ask for leave, a late start or work from home in Requests, as early as you can. Your manager approves or declines it in the app.',
            'Your leave entitlement is in your appointment letter and follows your state’s law.',
          ] },
          { heading: 'Client privacy', body: [
            'Client names, phone numbers, appointments and treatment details are confidential. Use them only to serve the client, and never copy them to your own phone or share them.',
            'Never photograph or film a client without their permission, and never post client photos on social media without their written consent.',
          ] },
          { heading: 'A safe workplace', body: [
            'The studio does not tolerate sexual harassment. Under the POSH Act, 2013, you can complain to the studio’s Internal Committee, or, if the studio has fewer than 10 employees, to the Local Committee set up by your District Officer.',
            'Complaints are kept confidential, and no one is penalised for making one in good faith.',
          ] },
        ],
      };
    }
    case 'team': return {
      title: LEGAL_TITLES.team,
      intro: `As a branch manager or admin at ${studio}, you can see other people’s personal data: their hours, selfies, locations, pay and requests. These responsibilities come with that access.`,
      sections: [
        { heading: 'Use it only for work', body: [
          'Look at people’s records only to run the studio: attendance, pay, leave and scheduling.',
          'Don’t download, screenshot, forward or post anyone’s data, selfies or pay outside the studio. Keep CSV exports on a studio device and delete them when you are done.',
        ] },
        { heading: 'Keep records true', body: [
          'Correct or add attendance only with a true reason. Never mark someone present who was not working, or change a record to hide a mistake.',
          'Every change you make is kept in the history with your name and reason, and the owner can see it.',
        ] },
        { heading: 'Respect people’s choices', body: [
          'Staff may say no to face check or location. Don’t pressure them. Record their attendance by hand instead, and treat them the same as everyone else.',
        ] },
        { heading: 'Pass on requests and problems at once', body: [
          `If someone asks to see, correct or delete their data, or complains about how it is used, pass it to ${contact} the same day.`,
          'If a phone with the app is lost, a password leaks or data may have reached the wrong person, tell the owner at once. The studio must report personal data breaches to the Data Protection Board of India and to the people affected.',
        ] },
      ],
    };
  }
}
