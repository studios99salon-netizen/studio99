'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** The dashboard's old sign-in address: everyone now signs in at /login/. Kept so bookmarks still work. */
export default function DashboardLoginMoved() {
  const router = useRouter();
  useEffect(() => { router.replace('/login/'); }, [router]);
  return null;
}
