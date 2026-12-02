'use client';

import Link, { useLinkStatus } from 'next/link';
import { ChevronsUpDown, Loader2, type LucideIcon } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { cn } from '@/lib/utils';
import {
  SERVICE_SETTINGS_GROUPS,
  serviceSettingsHref,
  type ServiceSettingsSection,
} from './sections';

/** The section icon, swapped for a spinner while its section loads, so a click answers at once. */
function SectionIcon({ icon: Icon, active }: { icon: LucideIcon; active: boolean }) {
  const { pending } = useLinkStatus();
  return pending ? (
    <Loader2
      aria-hidden="true"
      className="h-4 w-4 shrink-0 text-muted-foreground motion-safe:animate-spin"
    />
  ) : (
    <Icon
      aria-hidden="true"
      className={cn(
        'h-4 w-4 shrink-0 transition-colors',
        active ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground'
      )}
    />
  );
}

/** Visible text, not only colour: a section still missing something it needs. */
function SetupPill({ reason }: { reason: string }) {
  return (
    <span
      title={reason}
      className="shrink-0 rounded-full bg-status-elevated-soft px-1.5 py-px text-2xs font-semibold text-status-elevated-deep dark:bg-status-elevated/15 dark:text-amber-300"
    >
      Set up<span className="sr-only">: {reason}</span>
    </span>
  );
}

/**
 * Grouped settings menu: a sticky column from `lg` up, one grouped picker below it. A section that
 * needs attention (e.g. no escalation policy) carries a "Set up" label with the reason.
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
  const current = groups
    .flatMap(group => group.sections.map(section => ({ ...section, group: group.label })))
    .find(section => section.id === active);
  const attentionCount = Object.keys(attention).length;

  return (
    <>
      <div className="lg:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Settings section: ${current?.label ?? 'General'}`}
              className="flex min-h-12 w-full items-center gap-3 rounded-lg border border-border bg-card px-3 text-left shadow-xs transition-colors hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {current && (
                <current.icon aria-hidden="true" className="h-4 w-4 shrink-0 text-foreground" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground">{current?.group}</span>
                <span className="block truncate text-sm font-medium text-foreground">
                  {current?.label}
                </span>
              </span>
              {attentionCount > 0 && (
                <span className="shrink-0 rounded-full bg-status-elevated-soft px-1.5 py-px text-2xs font-semibold text-status-elevated-deep dark:bg-status-elevated/15 dark:text-amber-300">
                  {attentionCount} to set up
                </span>
              )}
              <ChevronsUpDown
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-muted-foreground"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-h-[70vh] w-(--radix-dropdown-menu-trigger-width) max-w-[calc(100vw-2rem)] overflow-y-auto"
          >
            {groups.map((group, index) => (
              <DropdownMenuGroup key={group.label}>
                {index > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                  {group.label}
                </DropdownMenuLabel>
                {group.sections.map(section => {
                  const isActive = section.id === active;
                  return (
                    <DropdownMenuItem key={section.id} asChild className="min-h-11 gap-2.5">
                      <Link
                        href={serviceSettingsHref(serviceId, section.id)}
                        scroll={false}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(isActive && 'bg-muted font-medium')}
                      >
                        <section.icon
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 flex-1 truncate">{section.label}</span>
                        {attention[section.id] && <SetupPill reason={attention[section.id]!} />}
                      </Link>
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <nav aria-label="Service settings" className="hidden lg:sticky lg:top-4 lg:block">
        <div className="space-y-4">
          {groups.map(group => (
            <div
              key={group.label}
              className={cn(group.label === 'Advanced' && 'border-t border-border pt-4')}
            >
              <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">{group.label}</p>
              <ul className="space-y-px">
                {group.sections.map(section => {
                  const isActive = section.id === active;
                  const reason = attention[section.id];
                  const danger = section.id === 'danger';
                  return (
                    <li key={section.id}>
                      <Link
                        href={serviceSettingsHref(serviceId, section.id)}
                        scroll={false}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'group flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors duration-150 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                          isActive
                            ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                          danger && !isActive && 'hover:text-destructive'
                        )}
                      >
                        <SectionIcon icon={section.icon} active={isActive} />
                        <span className="min-w-0 flex-1 truncate">{section.label}</span>
                        {reason && <SetupPill reason={reason} />}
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
