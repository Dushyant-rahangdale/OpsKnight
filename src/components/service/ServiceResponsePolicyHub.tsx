'use client';

import type { ComponentProps, ReactNode } from 'react';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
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
  // Stacked rather than tabbed so switching never unmounts a form with unsaved edits.
  return (
    <div className="space-y-4">
      {suggest && (
        <SettingsSection
          title="Targets from history"
          description="SLA targets and support hours suggested from the last 90 days of incidents."
        >
          <div className="py-4">{suggest}</div>
        </SettingsSection>
      )}
      <IncidentSlaPolicySettings
        scopeKey={`service:${serviceId}`}
        policy={incidentSlaPolicy}
        workspacePolicy={workspaceIncidentSlaPolicy}
        canManage={canManageSla}
      />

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
  );
}
