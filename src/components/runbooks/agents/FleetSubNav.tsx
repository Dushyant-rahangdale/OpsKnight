'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bot, KeyRound, Network, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FLEET_SECTIONS, isFleetSectionActive, type FleetSection } from './fleet-routes';

const ICONS: Record<FleetSection, typeof Bot> = {
  agents: Bot,
  pools: Network,
  secrets: KeyRound,
  security: ShieldCheck,
};

export function FleetSubNav({ canManageSecrets }: { canManageSecrets: boolean }) {
  const pathname = usePathname() ?? '';
  const sections = FLEET_SECTIONS.filter(section => section.key !== 'secrets' || canManageSecrets);

  return (
    <nav aria-label="Infrastructure sections" className="no-scrollbar overflow-x-auto">
      <div className="inline-flex min-w-max items-center gap-1 rounded-lg border border-border/80 bg-muted/50 p-1">
        {sections.map(section => {
          const active = isFleetSectionActive(pathname, section.key);
          const Icon = ICONS[section.key];
          return (
            <Link
              key={section.key}
              href={section.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-9 items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'bg-background text-foreground shadow-2xs ring-1 ring-border'
                  : 'text-muted-foreground hover:bg-background/70 hover:text-foreground'
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  'h-3.5 w-3.5 shrink-0',
                  active ? 'text-primary' : 'text-muted-foreground'
                )}
              />
              {section.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
