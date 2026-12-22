import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '../../generated.css';

export const metadata: Metadata = {
  title: 'Studio99',
  description: 'Good hair days start here. Cuts, colour and care from a team that loves the craft.',
};

export default function WelcomeLayout({ children }: { children: ReactNode }) {
  return children;
}
