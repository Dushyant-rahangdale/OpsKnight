'use client';

import type { ComponentProps, ReactNode } from 'react';
import { Clock, ShieldAlert, Sparkles, Timer } from 'lucide-react';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Badge } from '@/components/ui/shadcn/badge';
import IncidentSlaPolicySettings from '@/components/incident-sla/IncidentSlaPolicySettings';
import IncidentClassificationSettings from '@/components/incident-sla/IncidentClassificationSettings';
import ServiceSupportHoursSettings from '@/components/service/ServiceSupportHoursSettings';

interface SupportHoursExceptionInput {
  localDate: string | Date;
  available: boolean;
  startMinute: number | null;
  endMinute: number | null;
  label?: string | null;
}

interface ServiceResponsePolicyHubProps {
  serviceId: string;
  incidentSlaPolicy: ComponentProps<typeof IncidentSlaPolicySettings>['policy'];
  workspaceIncidentSlaPolicy: ComponentProps<typeof IncidentSlaPolicySettings>['workspacePolicy'];
  incidentClassificationPolicy: {
    version: number;
    derivePriorityFromUrgency: boolean;
    priorityFallbackMode?: string | null;
    rules: Array<{
      matchValue: string;
      priorityMode?: string | null;
      priority?: string | null;
      urgencyMode?: string | null;
      urgency?: string | null;
    }>;
  } | null;
  responseSupportHoursPolicy: {
    version?: number;
    timezone?: string;
    mode?: string;
    windows?: Array<{
      dayOfWeek: number;
      startMinute: number;
      endMinute: number;
    }>;
    exceptions?: SupportHoursExceptionInput[];
  } | null;
  canManage: boolean;
  /** SLA targets are admin-only (they can be loosened); the other policies follow `canManage`. */
  canManageSla: boolean;
  /** "Suggest targets from history"; the page passes it only while AI helpers are on. */
  suggest?: ReactNode;
}

function supportHoursBadgeLabel(mode?: string): string {
  switch (mode) {
    case 'ALWAYS':
      return '24x7';
    case 'SCHEDULED':
      return 'Custom hours';
    case 'INHERIT':
    default:
      return 'Workspace';
  }
}

export default function ServiceResponsePolicyHub({
  serviceId,
  incidentSlaPolicy,
  workspaceIncidentSlaPolicy,
  incidentClassificationPolicy,
  responseSupportHoursPolicy,
  canManage,
  canManageSla,
  suggest,
}: ServiceResponsePolicyHubProps) {
  const slaLabel =
    incidentSlaPolicy && !incidentSlaPolicy.inheritWorkspace
      ? `Custom · v${incidentSlaPolicy.version}`
      : 'Workspace';
  const classificationCount = incidentClassificationPolicy?.rules.length ?? 0;
  const supportLabel = supportHoursBadgeLabel(responseSupportHoursPolicy?.mode);

  const jumpLinks = [
    { href: '#sla-policy', label: 'Response SLA', status: slaLabel, Icon: Timer },
    {
      href: '#classification-policy',
      label: 'Alert classification',
      status: classificationCount > 0 ? `${classificationCount} rules` : 'Default',
      Icon: ShieldAlert,
    },
    { href: '#support-hours', label: 'Support hours', status: supportLabel, Icon: Clock },
  ];

  // Stacked rather than tabbed so switching never unmounts a form with unsaved edits.
  return (
    <div className="space-y-4">
      <nav
        aria-label="Response policy sections"
        className="grid grid-cols-1 gap-2 rounded-xl border border-border/80 bg-muted/35 p-2 sm:grid-cols-3 dark:bg-muted/20"
      >
        {jumpLinks.map(({ href, label, status, Icon }) => (
          <a
            key={href}
            href={href}
            className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border/75 bg-card px-3 py-2 text-xs font-medium text-foreground shadow-2xs transition-colors hover:border-border hover:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </span>
            <Badge variant="secondary" size="xs" className="shrink-0 tabular-nums">
              {status}
            </Badge>
          </a>
        ))}
      </nav>

      {suggest && (
        <SettingsSection
          title="Targets from history"
          icon={<Sparkles className="h-4 w-4 text-primary" />}
          description="SLA targets and support hours suggested from the last 90 days of incidents."
        >
          <div className="py-4">{suggest}</div>
        </SettingsSection>
      )}

      <div id="sla-policy" className="scroll-mt-20">
        <IncidentSlaPolicySettings
          scopeKey={`service:${serviceId}`}
          policy={incidentSlaPolicy}
          workspacePolicy={workspaceIncidentSlaPolicy}
          canManage={canManageSla}
        />
      </div>

      <div id="classification-policy" className="scroll-mt-20">
        <IncidentClassificationSettings
          scopeKey={`service:${serviceId}`}
          policy={
            incidentClassificationPolicy
              ? {
                  version: incidentClassificationPolicy.version,
                  derivePriorityFromUrgency: incidentClassificationPolicy.derivePriorityFromUrgency,
                  priorityFallbackMode: incidentClassificationPolicy.priorityFallbackMode as
                    'INHERIT' | 'ENABLED' | 'DISABLED' | undefined,
                  rules: incidentClassificationPolicy.rules.map(rule => ({
                    matchValue: rule.matchValue as 'critical' | 'error' | 'warning' | 'info',
                    priorityMode: rule.priorityMode as
                      'INHERIT' | 'FALLBACK' | 'SET' | 'CLEAR' | undefined,
                    priority: rule.priority as 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | null,
                    urgencyMode: rule.urgencyMode as 'INHERIT' | 'SET' | 'DEFAULT' | undefined,
                    urgency: rule.urgency as 'HIGH' | 'MEDIUM' | 'LOW' | null,
                  })),
                }
              : null
          }
        />
      </div>

      <div id="support-hours" className="scroll-mt-20">
        <ServiceSupportHoursSettings
          serviceId={serviceId}
          policy={
            responseSupportHoursPolicy
              ? {
                  version: responseSupportHoursPolicy.version ?? 0,
                  timezone: responseSupportHoursPolicy.timezone ?? 'UTC',
                  mode:
                    (responseSupportHoursPolicy.mode as 'INHERIT' | 'ALWAYS' | 'SCHEDULED') ??
                    'INHERIT',
                  windows: responseSupportHoursPolicy.windows ?? [],
                  exceptions: responseSupportHoursPolicy.exceptions
                    ? responseSupportHoursPolicy.exceptions.map(
                        (exc: SupportHoursExceptionInput) => ({
                          localDate:
                            typeof exc.localDate === 'string'
                              ? exc.localDate
                              : exc.localDate.toISOString().slice(0, 10),
                          available: exc.available,
                          startMinute: exc.startMinute ?? 0,
                          endMinute: exc.endMinute ?? 1440,
                          label: exc.label ?? null,
                        })
                      )
                    : [],
                }
              : null
          }
          canManage={canManage}
        />
      </div>
    </div>
  );
}
