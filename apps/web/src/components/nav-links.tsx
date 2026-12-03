'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const SECTIONS = [
  { href: '/drivers', label: 'Drivers' },
  { href: '/trips', label: 'Trips' },
  { href: '/fares', label: 'Fares & areas' },
  { href: '/hotspots', label: 'Hotspots' },
];

/** The dashboard sections, with the current one in yellow. */
export function NavLinks() {
  const path = usePathname();
  return (
    <nav className="sections" aria-label="Sections">
      {SECTIONS.map((s) => (
        <Link key={s.href} href={s.href} aria-current={path.startsWith(s.href) ? 'page' : undefined}>
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
