'use client';

import Link from 'next/link';
import { LinkTabs } from '@/components/settings/layout/LinkTabs';
import { cn } from '@/lib/utils';
import {
  SERVICE_SETTINGS_GROUPS,
  serviceSettingsHref,
  type ServiceSettingsSection,
} from './sections';

/**
 * Grouped settings menu: a sticky column from `lg` up, the shared section picker below it. A section that
 * needs attention (e.g. no escalation policy) carries an amber dot, with the reason for screen readers.
 */
export function ServiceSettingsNav({
  serviceId,
  active,
  hidden = [],
  attention = {},
}: {
  serviceId: string;
  active: ServiceSettingsSection;
  hidden?: readonly ServiceSettingsSection[];
  attention?: Partial<Record<ServiceSettingsSection, string>>;
}) {
  const groups = SERVICE_SETTINGS_GROUPS.map(group => ({
    ...group,
    sections: group.sections.filter(section => !hidden.includes(section.id)),
  })).filter(group => group.sections.length > 0);

  return (
    <>
      <div className="lg:hidden">
        <LinkTabs
          label="Settings section"
          activeHref={serviceSettingsHref(serviceId, active)}
          items={groups.flatMap(group =>
            group.sections.map(section => ({
              href: serviceSettingsHref(serviceId, section.id),
              label: attention[section.id] ? `${section.label} •` : section.label,
            }))
          )}
        />
      </div>
      <nav aria-label="Service settings" className="hidden lg:sticky lg:top-4 lg:block">
        <div className="space-y-5">
          {groups.map(group => (
            <div key={group.label}>
              <p className="px-3 pb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.sections.map(section => {
                  const isActive = section.id === active;
                  const reason = attention[section.id];
                  return (
                    <li key={section.id}>
                      <Link
                        href={serviceSettingsHref(serviceId, section.id)}
                        scroll={false}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'flex min-h-9 items-center justify-between gap-2 rounded-md px-3 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                          isActive
                            ? 'bg-muted font-medium text-foreground'
                            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                          section.id === 'danger' && !isActive && 'hover:text-destructive'
                        )}
                      >
                        <span className="truncate">{section.label}</span>
                        {reason && (
                          <span className="flex shrink-0 items-center" title={reason}>
                            <span
                              aria-hidden="true"
                              className="h-2 w-2 rounded-full bg-status-elevated"
                            />
                            <span className="sr-only">Needs attention: {reason}</span>
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>
    </>
  );
}
