'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { BarChart3, CalendarClock, LayoutDashboard } from 'lucide-react';
import { cn } from '@/lib/utils';

const TABS = [
  {
    href: '/reports',
    label: 'Overview',
    icon: BarChart3,
    match: (path: string) => path === '/reports' || path.startsWith('/reports/business-impact'),
  },
  {
    href: '/reports/dashboards',
    label: 'Dashboards',
    icon: LayoutDashboard,
    match: (path: string) => path.startsWith('/reports/dashboards'),
  },
  {
    href: '/reports/schedules',
    label: 'Scheduled',
    icon: CalendarClock,
    match: (path: string) => path.startsWith('/reports/schedules'),
  },
];

/** Tabs across the Reports area. Hidden in TV presentation (?present=1). */
export default function ReportsNav() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (searchParams.get('present') === '1' || pathname.endsWith('/print')) return null;
  return (
    <nav aria-label="Analytics" className="-mx-1 mb-4 overflow-x-auto sm:mb-5">
      <ul className="inline-flex min-w-full gap-1 border-b px-1 sm:min-w-0">
        {TABS.map(tab => {
          const active = tab.match(pathname);
          const Icon = tab.icon;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  '-mb-px inline-flex h-10 items-center gap-2 border-b-2 px-3 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'border-foreground text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
