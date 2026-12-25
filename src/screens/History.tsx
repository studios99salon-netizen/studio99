'use client';

import AttendanceLog from '../components/AttendanceLog';
import PageHeader from '../components/PageHeader';

export default function History({ preview = false }: { preview?: boolean }) {
  return <><PageHeader title="Last 7 days" backHref={preview ? '/preview/attendance' : '/attendance'} /><AttendanceLog preview={preview} /></>;
}
