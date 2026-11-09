'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ComponentProps } from 'react';

type Props = ComponentProps<typeof Link> & { end?: boolean };

export default function NavLink({ href, end = false, className = '', children, ...props }: Props) {
  const path = usePathname().replace(/\/$/, '') || '/';
  const target = String(href).replace(/\/$/, '') || '/';
  const active = path === target || (!end && path.startsWith(`${target}/`));
  return <Link href={href} aria-current={active ? 'page' : undefined} className={`${className}${active ? ' active' : ''}`} {...props}>{children}</Link>;
}
