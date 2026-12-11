import { Suspense } from 'react';
import InvoiceView from '../../../../screens/dashboard/InvoiceView';

export default function Page() {
  return <Suspense fallback={<p className="muted" role="status">Loading invoice…</p>}><InvoiceView /></Suspense>;
}
