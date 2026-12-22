'use client';

import Link from 'next/link';
import { useState } from 'react';
import { BullhornIcon, HistoryIcon, ImportIcon, ListIcon, PinIcon, ReceiptIcon, ShieldIcon, UserGearIcon, type FaIcon } from './icons';
import DinggImportDialog from './DinggImport';
import { PriceListDialog, ProfileDialog } from './Invoices';

type Open = 'prices' | 'details' | 'dingg';
interface Card { icon: FaIcon; title: string; body: string; href?: string; open?: Open }
const GROUPS: { title: string; cards: Card[] }[] = [
  { title: 'Invoice configurations', cards: [
    { icon: ReceiptIcon, title: 'Invoice details', body: 'Salon name, address, GSTIN, tax and the note on bills', open: 'details' },
    { icon: ListIcon, title: 'Services and prices', body: 'The price list offered while billing', open: 'prices' },
    { icon: ImportIcon, title: 'Import from Dingg', body: 'Bring over past bills and clients', open: 'dingg' },
  ] },
  { title: 'Business setup', cards: [
    { icon: PinIcon, title: 'Branches', body: 'Locations, shift hours, holidays and attendance start', href: '/dashboard/branches/' },
    { icon: UserGearIcon, title: 'Permissions', body: 'Who can sign in and what they can do', href: '/dashboard/people/' },
    { icon: BullhornIcon, title: 'Messages', body: 'Send a message to the team', href: '/dashboard/messages/' },
  ] },
  { title: 'Records and privacy', cards: [
    { icon: HistoryIcon, title: 'History and control', body: 'See, undo and freeze changes', href: '/dashboard/history/' },
    { icon: ShieldIcon, title: 'Privacy and consent', body: 'Staff consent and data requests', href: '/dashboard/privacy/' },
  ] },
];

/** Settings as cards in groups, as in Dingg. */
export default function Settings() {
  const [open, setOpen] = useState<Open | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const done = (message: string) => { setOpen(null); setNotice(message); };
  return <div className="db-page">
    <h1 className="sr-only">Settings</h1>
    {notice && <p className="notice" role="status">{notice}</p>}
    {GROUPS.map((g) => <section key={g.title} className="dg-settings"><h2>{g.title}</h2><div>
      {g.cards.map(({ icon: I, title, body, href, open: dialog }) => {
        const inner = <><i><I size={18} /></i><span><b>{title}</b><small>{body}</small></span></>;
        return href ? <Link key={title} href={href}>{inner}</Link> : <button key={title} type="button" onClick={() => setOpen(dialog!)}>{inner}</button>;
      })}
    </div></section>)}
    {open === 'prices' && <PriceListDialog onClose={() => setOpen(null)} onSaved={done} />}
    {open === 'details' && <ProfileDialog onClose={() => setOpen(null)} onSaved={() => done('Invoice details saved. New invoices use them.')} />}
    {open === 'dingg' && <DinggImportDialog onClose={() => setOpen(null)} onDone={done} />}
  </div>;
}
