import { Suspense } from 'react';
import Requests from '../../../screens/Requests';

export default function Page() {
  return <Suspense fallback={<p className="muted">Loading requests…</p>}><Requests preview /></Suspense>;
}
