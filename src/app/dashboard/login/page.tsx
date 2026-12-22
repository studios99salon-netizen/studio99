'use client';

import { useEffect } from 'react';

/** The dashboard's old sign-in address: everyone now signs in at /login/. Kept so bookmarks still work. */
export default function DashboardLoginMoved() {
  useEffect(() => { window.location.replace('/login/'); }, []);
  return null;
}
