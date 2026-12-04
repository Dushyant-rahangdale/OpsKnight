'use client';

import Link from 'next/link';
import {
  GroupedMobilePicker,
  GroupedNavBadge,
  GroupedRailContainer,
  GroupedRailGroup,
  GroupedRailNextLink,
} from '@/components/navigation/GroupedNavigation';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/shadcn/dropdown-menu';
import { cn } from '@/lib/utils';
import {
  SERVICE_SETTINGS_GROUPS,
  serviceSettingsHref,
  type ServiceSettingsSection,
} from './sections';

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
        <GroupedMobilePicker
          ariaLabel={`Settings section: ${current?.label ?? 'General'}`}
          eyebrow={current?.group}
          label={current?.label ?? 'General'}
          icon={
            current ? (
              <current.icon aria-hidden="true" className="h-4 w-4 shrink-0 text-foreground" />
            ) : undefined
          }
          badge={
            attentionCount > 0 ? (
              <GroupedNavBadge label={`${attentionCount} to set up`} tone="attention" />
            ) : undefined
          }
        >
          {groups.map((group, index) => (
            <DropdownMenuGroup key={group.label}>
              {index > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                {group.label}
              </DropdownMenuLabel>
              {group.sections.map(section => {
                const isActive = section.id === active;
                const reason = attention[section.id];
                return (
                  <DropdownMenuItem key={section.id} asChild className="min-h-11 gap-2.5">
                    <Link
                      href={serviceSettingsHref(serviceId, section.id)}
                      prefetch={false}
                      scroll={false}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(isActive && 'bg-muted font-medium')}
                    >
                      <section.icon
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 flex-1 truncate">{section.label}</span>
                      {reason && (
                        <GroupedNavBadge
                          label="Set up"
                          tone="attention"
                          srPrefix={reason}
                          title={reason}
                        />
                      )}
                    </Link>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          ))}
        </GroupedMobilePicker>
      </div>

      <GroupedRailContainer ariaLabel="Service settings">
        {groups.map(group => (
          <GroupedRailGroup
            key={group.label}
            label={group.label}
            divided={group.label === 'Advanced'}
          >
            {group.sections.map(section => {
              const reason = attention[section.id];
              return (
                <GroupedRailNextLink
                  key={section.id}
                  href={serviceSettingsHref(serviceId, section.id)}
                  scroll={false}
                  label={section.label}
                  icon={section.icon}
                  active={section.id === active}
                  danger={section.id === 'danger'}
                  badge={
                    reason ? (
                      <GroupedNavBadge
                        label="Set up"
                        tone="attention"
                        srPrefix={reason}
                        title={reason}
                      />
                    ) : undefined
                  }
                />
              );
            })}
          </GroupedRailGroup>
        ))}
      </GroupedRailContainer>
    </>
  );
}
