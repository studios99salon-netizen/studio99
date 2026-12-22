import { Suspense } from 'react';
import ClientView from '../../../../screens/dashboard/ClientView';

export default function Page() {
  return <Suspense fallback={<p className="muted" role="status">Loading client…</p>}><ClientView /></Suspense>;
}
