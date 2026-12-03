'use client';

import useSWR from 'swr';
import type { Consent, PrivacyContact } from '../consent';
import { legalText, type LegalDoc } from '../legal';
import { useTodayAttendance } from '../attendance-data';
import Dialog from './Dialog';

export interface PrivacyInfo { consent: Consent; contact: PrivacyContact | null; versions: { terms: string; team: string } }

/** Profile → Privacy and onboarding both read this; `null` key in previews keeps them offline. */
export function usePrivacyInfo(enabled = true) {
  return useSWR<PrivacyInfo, Error>(enabled ? '/api/consent' : null);
}

/** One of the documents people agree to, as a sheet over the current screen. */
export default function LegalSheet({ doc, contact, preview = false, onClose }: {
  doc: LegalDoc; contact: PrivacyContact | null; preview?: boolean; onClose: () => void;
}) {
  // Studio policies quote today's shift rules; other documents don't need them.
  const { data: today } = useTodayAttendance(!preview && doc === 'policies');
  const text = legalText(doc, { contact, rules: today?.rules ?? null });
  return <Dialog label={text.title} onClose={onClose} className="legal-sheet">
    {/* Focus the title, not the Done button at the bottom, so the sheet opens at the top. */}
    <div className="section-heading"><h2 tabIndex={-1} autoFocus>{text.title}</h2></div>
    <p className="legal-intro">{text.intro}</p>
    {text.sections.map((s) => <section key={s.heading} className="legal-section">
      <h3>{s.heading}</h3>
      {s.body.map((p) => <p key={p}>{p}</p>)}
    </section>)}
    <button className="btn primary block legal-done" onClick={onClose}>Done</button>
  </Dialog>;
}
