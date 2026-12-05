'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { InlineNotice } from '@/components/ui/InlineNotice';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { notify } from '@/lib/toast';
import {
  saveScopedClassificationPolicyAction,
  saveWorkspaceClassificationPolicyAction,
} from '@/app/(app)/settings/incident-sla/actions';
import { INCIDENT_PRIORITIES, getIncidentPriorityDefinition } from '@/lib/incidents/priority';
import {
  ALERT_SEVERITIES,
  defaultAlertClassification,
  type AlertSeverity,
} from '@/lib/incidents/classification-contract';
import { Loader2, Tags } from 'lucide-react';

type Priority = (typeof INCIDENT_PRIORITIES)[number];
type Urgency = 'HIGH' | 'MEDIUM' | 'LOW';
type Rule = {
  matchValue: AlertSeverity;
  priorityMode?: 'INHERIT' | 'FALLBACK' | 'SET' | 'CLEAR';
  priority: Priority | null;
  urgencyMode?: 'INHERIT' | 'SET' | 'DEFAULT';
  urgency: Urgency | null;
};

function defaultRule(severity: AlertSeverity, scoped: boolean): Omit<Rule, 'matchValue'> {
  // A scoped row nobody edited keeps following the workspace policy; CLEAR would block it.
  if (scoped)
    return { priorityMode: 'INHERIT', priority: null, urgencyMode: 'INHERIT', urgency: null };
  const classification = defaultAlertClassification(severity);
  return {
    priorityMode: classification.priority ? 'SET' : 'CLEAR',
    priority: classification.priority,
    urgencyMode: 'SET',
    urgency: classification.urgency,
  };
}

const SEVERITY_BADGE: Record<AlertSeverity, 'danger' | 'warning' | 'info'> = {
  critical: 'danger',
  error: 'warning',
  warning: 'warning',
  info: 'info',
};

export default function IncidentClassificationSettings({
  policy,
  scopeKey = 'workspace',
  embedded = false,
}: {
  policy: {
    version: number;
    derivePriorityFromUrgency: boolean;
    priorityFallbackMode?: 'INHERIT' | 'ENABLED' | 'DISABLED';
    rules: Rule[];
  } | null;
  scopeKey?: string;
  embedded?: boolean;
}) {
  const [version, setVersion] = useState(policy?.version ?? 0);
  const [fallbackMode, setFallbackMode] = useState<'INHERIT' | 'ENABLED' | 'DISABLED'>(
    policy?.priorityFallbackMode ??
      (policy?.derivePriorityFromUrgency
        ? 'ENABLED'
        : scopeKey === 'workspace'
          ? 'DISABLED'
          : 'INHERIT')
  );
  const [rules, setRules] = useState<Rule[]>(() =>
    ALERT_SEVERITIES.map(matchValue => ({
      matchValue,
      ...(policy?.rules.find(rule => rule.matchValue === matchValue) ??
        defaultRule(matchValue, scopeKey !== 'workspace')),
    }))
  );
  const [pending, startTransition] = useTransition();

  const update = (matchValue: AlertSeverity, patch: Partial<Rule>) =>
    setRules(current =>
      current.map(rule => (rule.matchValue === matchValue ? { ...rule, ...patch } : rule))
    );

  const save = () =>
    startTransition(async () => {
      try {
        const saveAction =
          scopeKey === 'workspace'
            ? saveWorkspaceClassificationPolicyAction
            : saveScopedClassificationPolicyAction;
        const result = await saveAction({
          ...(scopeKey === 'workspace' ? {} : { scopeKey }),
          expectedVersion: version,
          derivePriorityFromUrgency: fallbackMode === 'ENABLED',
          priorityFallbackMode: fallbackMode,
          rules,
        });
        if (!result.ok) {
          notify.error(result.message);
          return;
        }
        setVersion(result.version);
        notify.success('Classification policy saved for future incidents.');
      } catch {
        notify.error('Unable to save the alert classification policy. Try again.');
      }
    });

  const content = (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Alerts always set notification urgency. Set a priority (P1–P5) only when an alert should
        start an SLA.
      </p>

      <div className="overflow-hidden rounded-md border border-border">
        <div
          aria-hidden="true"
          className="hidden grid-cols-[1fr_1.3fr_1.1fr] gap-3 border-b border-border bg-muted/30 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid"
        >
          <span>Alert severity</span>
          <span>Priority</span>
          <span>Urgency</span>
        </div>

        <ul className="divide-y divide-border">
          {rules.map(rule => {
            return (
              <li
                key={rule.matchValue}
                className="grid grid-cols-2 items-center gap-2 p-3 sm:grid-cols-[1fr_1.3fr_1.1fr] sm:gap-3"
              >
                <div className="col-span-2 sm:col-span-1">
                  <Badge variant={SEVERITY_BADGE[rule.matchValue]} size="sm" className="capitalize">
                    {rule.matchValue}
                  </Badge>
                </div>

                {/* Priority Selector */}
                <Select
                  value={
                    (rule.priorityMode ?? (rule.priority ? 'SET' : 'CLEAR')) === 'SET'
                      ? rule.priority!
                      : (rule.priorityMode ?? 'CLEAR')
                  }
                  disabled={pending}
                  onValueChange={value =>
                    update(rule.matchValue, {
                      priorityMode:
                        value === 'INHERIT'
                          ? 'INHERIT'
                          : value === 'FALLBACK'
                            ? 'FALLBACK'
                            : value === 'CLEAR'
                              ? 'CLEAR'
                              : 'SET',
                      priority:
                        value === 'INHERIT' || value === 'FALLBACK' || value === 'CLEAR'
                          ? null
                          : (value as Priority),
                    })
                  }
                >
                  <SelectTrigger
                    aria-label={`Priority for ${rule.matchValue} alerts`}
                    className="h-10 bg-background sm:h-9"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {scopeKey !== 'workspace' && (
                      <SelectItem value="INHERIT">Inherit workspace</SelectItem>
                    )}
                    <SelectItem value="FALLBACK">Use urgency fallback</SelectItem>
                    <SelectItem value="CLEAR">No automatic priority</SelectItem>
                    {INCIDENT_PRIORITIES.map(priority => (
                      <SelectItem key={priority} value={priority}>
                        <span className="font-mono font-bold mr-1.5">{priority}</span>
                        {getIncidentPriorityDefinition(priority).label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {/* Urgency Selector */}
                <Select
                  value={(rule.urgencyMode ?? 'SET') === 'SET' ? rule.urgency! : rule.urgencyMode}
                  disabled={pending}
                  onValueChange={value =>
                    update(rule.matchValue, {
                      urgencyMode:
                        value === 'INHERIT' ? 'INHERIT' : value === 'DEFAULT' ? 'DEFAULT' : 'SET',
                      urgency:
                        value === 'INHERIT' || value === 'DEFAULT' ? null : (value as Urgency),
                    })
                  }
                >
                  <SelectTrigger
                    aria-label={`Urgency for ${rule.matchValue} alerts`}
                    className="h-10 bg-background sm:h-9"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {scopeKey !== 'workspace' && (
                      <SelectItem value="INHERIT">Inherit workspace</SelectItem>
                    )}
                    <SelectItem value="DEFAULT">Severity default</SelectItem>
                    {(['HIGH', 'MEDIUM', 'LOW'] as const).map(urgency => (
                      <SelectItem key={urgency} value={urgency}>
                        <span className="font-semibold">{urgency}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-foreground">Urgency fallback</h3>
            <p className="text-xs text-muted-foreground">
              How alerts without a set priority get one from their urgency.
            </p>
          </div>
          <Badge variant={fallbackMode === 'ENABLED' ? 'success' : 'secondary'} size="sm">
            {fallbackMode === 'ENABLED' ? 'Fallback on' : 'Fallback off'}
          </Badge>
        </div>

        <Select
          value={fallbackMode}
          disabled={pending}
          onValueChange={value => setFallbackMode(value as typeof fallbackMode)}
        >
          <SelectTrigger aria-label="Urgency fallback mode" className="h-10 bg-background sm:h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {scopeKey !== 'workspace' && (
              <SelectItem value="INHERIT">Inherit workspace fallback setting</SelectItem>
            )}
            <SelectItem value="ENABLED">
              Enabled · HIGH &rarr; P1, MEDIUM &rarr; P3, LOW &rarr; P5
            </SelectItem>
            <SelectItem value="DISABLED">Disabled · No automatic priority fallback</SelectItem>
          </SelectContent>
        </Select>

        <p className="text-xs text-muted-foreground">
          “Disabled” here overrides an enabled workspace fallback. Severities set to “No automatic
          priority” stay unassigned.
        </p>

        {fallbackMode === 'ENABLED' &&
          rules.some(rule => (rule.priorityMode ?? 'CLEAR') === 'CLEAR') && (
            <InlineNotice tone="warning">
              Severities set to “No automatic priority” ignore this fallback. Pick “Use urgency
              fallback” on them to apply it.
            </InlineNotice>
          )}
      </div>
    </div>
  );

  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">Applies to alerts as they arrive.</p>
      <Button type="button" disabled={pending} onClick={save}>
        {pending && <Loader2 aria-hidden="true" className="mr-1.5 h-4 w-4 animate-spin" />}
        {pending ? 'Saving…' : 'Save classification policy'}
      </Button>
    </div>
  );

  if (embedded) {
    return (
      <div className="space-y-6">
        {content}
        <div className="border-t border-border pt-4">{footer}</div>
      </div>
    );
  }

  return (
    <SettingsSection
      title="Alert classification"
      icon={<Tags className="h-4 w-4" />}
      description="Map alert severity to notification urgency and, optionally, a response priority."
      action={
        <Badge variant="outline" size="sm" className="font-mono">
          v{version}
        </Badge>
      }
      contentClassName="py-4 md:py-5"
      footer={footer}
    >
      {content}
    </SettingsSection>
  );
}
