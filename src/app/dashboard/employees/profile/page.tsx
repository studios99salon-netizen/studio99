import { Suspense } from 'react';
import EmployeeProfile from '../../../../screens/dashboard/EmployeeProfile';

export default function Page() {
  return <Suspense fallback={<p className="muted" role="status">Loading employee…</p>}><EmployeeProfile /></Suspense>;
}
