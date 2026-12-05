'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { BarChart3, Boxes, CalendarClock, LayoutDashboard } from 'lucide-react';
import { cn } from '@/lib/utils';

const TABS = [
  {
    href: '/reports',
    label: 'Overview',
    icon: BarChart3,
    match: (path: string) => path === '/reports',
  },
  {
    href: '/reports/dashboards',
    label: 'Dashboards',
    icon: LayoutDashboard,
    match: (path: string) => path.startsWith('/reports/dashboards'),
  },
  {
    href: '/reports/business-impact',
    label: 'Business impact',
    icon: Boxes,
    match: (path: string) => path.startsWith('/reports/business-impact'),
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
    <nav aria-label="Analytics" className="no-scrollbar overflow-x-auto border-b border-border">
      <ul className="flex min-w-max items-center gap-1">
        {TABS.map(tab => {
          const active = tab.match(pathname);
          const Icon = tab.icon;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative -mb-px flex min-h-11 items-center gap-2 whitespace-nowrap border-b-2 px-3 pb-2.5 pt-2 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-0',
                  active
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'
                )}
              >
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0',
                    active ? 'text-primary' : 'text-muted-foreground'
                  )}
                  aria-hidden
                />
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
