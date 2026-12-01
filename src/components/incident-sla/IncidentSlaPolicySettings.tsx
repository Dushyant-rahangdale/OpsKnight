'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Badge } from '@/components/ui/shadcn/badge';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { notify } from '@/lib/toast';
import { saveIncidentSlaPolicyAction } from '@/app/(app)/settings/incident-sla/actions';
import { getIncidentPriorityDefinition } from '@/lib/incidents/priority';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

type Rule = {
  priority: string;
  ackTargetMs: number;
  resolveTargetMs: number;
  label: string | null;
};

type Policy = {
  version: number;
  inheritWorkspace: boolean;
  baseAckTargetMs: number | null;
  baseResolveTargetMs: number | null;
  rules: Rule[];
} | null;

const priorities = ['P1', 'P2', 'P3', 'P4', 'P5'] as const;
type Priority = (typeof priorities)[number];
type EditableRule = {
  priority: Priority;
  enabled: boolean;
  ack: string;
  resolve: string;
  label: string | null;
};

// No rounding: an API-set 90 000 ms target shows as 1.5 and saves back unchanged.
const minutes = (ms: number | null | undefined) => (ms == null ? '' : String(ms / 60000));
const toMs = (value: string) => Math.round(Number(value) * 60000);

const PRIORITY_BADGE: Record<Priority, 'danger' | 'warning' | 'info' | 'secondary'> = {
  P1: 'danger',
  P2: 'warning',
  P3: 'warning',
  P4: 'info',
  P5: 'secondary',
};

const ACK_PRESETS = [
  { label: '5m', value: '5' },
  { label: '15m', value: '15' },
  { label: '30m', value: '30' },
  { label: '1h', value: '60' },
];

const RESOLVE_PRESETS = [
  { label: '30m', value: '30' },
  { label: '1h', value: '60' },
  { label: '2h', value: '120' },
  { label: '4h', value: '240' },
  { label: '24h', value: '1440' },
];

export default function IncidentSlaPolicySettings({
  scopeKey,
  policy,
  workspacePolicy = null,
  canManage,
  embedded = false,
}: {
  scopeKey: string;
  policy: Policy;
  workspacePolicy?: Policy;
  canManage: boolean;
  embedded?: boolean;
}) {
  const isService = scopeKey.startsWith('service:');
  const [version, setVersion] = useState(policy?.version ?? 0);
  const [inherit, setInherit] = useState(isService && (policy?.inheritWorkspace ?? true));
  const [ack, setAck] = useState(minutes(policy?.baseAckTargetMs));
  const [resolve, setResolve] = useState(minutes(policy?.baseResolveTargetMs));
  const [rules, setRules] = useState<EditableRule[]>(() =>
    priorities.map(priority => {
      const rule = policy?.rules.find(candidate => candidate.priority === priority);
      return {
        priority,
        enabled: Boolean(rule),
        ack: minutes(rule?.ackTargetMs),
        resolve: minutes(rule?.resolveTargetMs),
        label: rule?.label ?? null,
      };
    })
  );
  const [pending, startTransition] = useTransition();

  const effectiveBase = inherit ? workspacePolicy : policy;
  const effectiveSource = inherit ? 'Workspace defaults' : 'Service policy';

  const updateRule = (
    priority: Priority,
    field: 'enabled' | 'ack' | 'resolve',
    value: boolean | string
  ) =>
    setRules(current =>
      current.map(rule => {
        if (rule.priority !== priority) return rule;
        if (field === 'enabled') return { ...rule, enabled: Boolean(value) };
        if (field === 'ack') return { ...rule, ack: String(value) };
        return { ...rule, resolve: String(value) };
      })
    );

  const submit = () => {
    const incompleteRule = rules.find(
      rule => rule.enabled && (rule.ack.trim() === '' || rule.resolve.trim() === '')
    );
    if (incompleteRule) {
      notify.error(`${incompleteRule.priority} needs both acknowledgement and resolution targets.`);
      return;
    }
    startTransition(async () => {
      try {
        const result = await saveIncidentSlaPolicyAction({
          scopeKey,
          expectedVersion: version,
          inheritWorkspace: inherit,
          baseAckTargetMs: inherit ? null : toMs(ack),
          baseResolveTargetMs: inherit ? null : toMs(resolve),
          rules: rules.flatMap(rule => {
            return rule.enabled
              ? [
                  {
                    priority: rule.priority,
                    ackTargetMs: toMs(rule.ack),
                    resolveTargetMs: toMs(rule.resolve),
                    label:
                      rule.label ??
                      `${rule.priority} ${getIncidentPriorityDefinition(rule.priority).label}`,
                  },
                ]
              : [];
          }),
        });
        if (!result.ok) {
          notify.error(result.message);
          return;
        }
        setVersion(result.version);
        notify.success('Incident response SLA policy saved for future incidents.');
      } catch {
        notify.error('Unable to save the incident response SLA policy. Try again.');
      }
    });
  };

  const presetClass = (active: boolean) =>
    cn(
      'inline-flex min-h-10 items-center rounded-md border px-2.5 text-xs transition-colors sm:min-h-8',
      'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
      active
        ? 'border-primary bg-primary text-primary-foreground'
        : 'border-border bg-muted/40 text-foreground hover:bg-muted'
    );

  const baseField = (
    field: 'ack' | 'resolve',
    label: string,
    value: string,
    setValue: (next: string) => void,
    presets: typeof ACK_PRESETS,
    placeholder: string
  ) => (
    <div className="space-y-2">
      <Label htmlFor={`${scopeKey}-${field}`}>{label}</Label>
      <div className="relative">
        <Input
          id={`${scopeKey}-${field}`}
          type="number"
          step="any"
          min="1"
          inputMode="numeric"
          value={value}
          disabled={!canManage || pending}
          onChange={e => setValue(e.target.value)}
          placeholder={placeholder}
          className="pr-14 font-mono"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
        >
          min
        </span>
      </div>
      <div role="group" aria-label={`${label} presets`} className="flex flex-wrap gap-1.5">
        {presets.map(p => (
          <button
            key={p.value}
            type="button"
            disabled={!canManage || pending}
            aria-pressed={value === p.value}
            onClick={() => setValue(p.value)}
            className={presetClass(value === p.value)}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );

  const content = (
    <div className="space-y-6">
      {isService && (
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <input
              id={`${scopeKey}-inherit`}
              type="checkbox"
              checked={inherit}
              disabled={!canManage || pending}
              onChange={e => setInherit(e.target.checked)}
              aria-describedby={`${scopeKey}-inherit-description`}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-border text-primary focus-visible:ring-2 focus-visible:ring-ring"
            />
            <div className="space-y-1">
              <label
                htmlFor={`${scopeKey}-inherit`}
                className="cursor-pointer text-sm font-medium text-foreground"
              >
                Inherit workspace defaults
              </label>
              <p id={`${scopeKey}-inherit-description`} className="text-xs text-muted-foreground">
                Base targets follow the workspace. You can still override single priorities below.
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-3 rounded-md border border-border bg-muted/30 p-3 sm:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Effective source</dt>
              <dd className="mt-0.5 truncate text-sm font-medium text-foreground">
                {effectiveBase
                  ? `${effectiveSource} · v${effectiveBase.version}`
                  : 'Not configured'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Acknowledge within</dt>
              <dd className="mt-0.5 text-sm font-medium text-foreground">
                {effectiveBase?.baseAckTargetMs == null
                  ? 'Unavailable'
                  : `${minutes(effectiveBase.baseAckTargetMs)} minutes`}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Resolve within</dt>
              <dd className="mt-0.5 text-sm font-medium text-foreground">
                {effectiveBase?.baseResolveTargetMs == null
                  ? 'Unavailable'
                  : `${minutes(effectiveBase.baseResolveTargetMs)} minutes`}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {!inherit && (
        <div className="space-y-3">
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-foreground">Base targets</h3>
            <p className="text-xs text-muted-foreground">Used when no priority override matches.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {baseField('ack', 'Acknowledge within', ack, setAck, ACK_PRESETS, 'e.g. 15')}
            {baseField(
              'resolve',
              'Resolve within',
              resolve,
              setResolve,
              RESOLVE_PRESETS,
              'e.g. 120'
            )}
          </div>
        </div>
      )}

      {(isService || scopeKey === 'workspace') && (
        <div className="space-y-3">
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-foreground">Priority overrides</h3>
            <p className="text-xs text-muted-foreground">
              Unchecked priorities use the base targets.
            </p>
          </div>

          <div className="overflow-hidden rounded-md border border-border">
            <div
              aria-hidden="true"
              className="hidden grid-cols-[1.5fr_1fr_1fr] gap-3 border-b border-border bg-muted/30 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid"
            >
              <span>Priority</span>
              <span>Acknowledge (min)</span>
              <span>Resolve (min)</span>
            </div>

            <ul className="divide-y divide-border">
              {rules.map(rule => {
                const priorityDef = getIncidentPriorityDefinition(rule.priority);
                return (
                  <li
                    key={rule.priority}
                    className="grid grid-cols-2 items-center gap-3 p-3 sm:grid-cols-[1.5fr_1fr_1fr]"
                  >
                    <div className="col-span-2 flex min-w-0 items-center gap-2.5 sm:col-span-1">
                      <input
                        type="checkbox"
                        id={`rule-enable-${rule.priority}`}
                        checked={rule.enabled}
                        disabled={!canManage || pending}
                        onChange={e => updateRule(rule.priority, 'enabled', e.target.checked)}
                        className="h-4 w-4 shrink-0 cursor-pointer rounded border-border text-primary focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <label
                        htmlFor={`rule-enable-${rule.priority}`}
                        className="flex min-w-0 cursor-pointer select-none items-center gap-2"
                      >
                        <Badge
                          variant={PRIORITY_BADGE[rule.priority]}
                          size="xs"
                          className="shrink-0 font-mono"
                        >
                          {rule.priority}
                        </Badge>
                        <span className="truncate text-sm text-foreground">
                          {priorityDef.label}
                        </span>
                      </label>
                    </div>

                    <Input
                      type="number"
                      step="any"
                      min="1"
                      inputMode="numeric"
                      value={rule.ack}
                      disabled={!canManage || pending || !rule.enabled}
                      onChange={e => updateRule(rule.priority, 'ack', e.target.value)}
                      placeholder={ack || '15'}
                      aria-label={`${rule.priority} Ack minutes`}
                      className="font-mono"
                    />

                    <Input
                      type="number"
                      step="any"
                      min="1"
                      inputMode="numeric"
                      value={rule.resolve}
                      disabled={!canManage || pending || !rule.enabled}
                      onChange={e => updateRule(rule.priority, 'resolve', e.target.value)}
                      placeholder={resolve || '120'}
                      aria-label={`${rule.priority} Resolve minutes`}
                      className="font-mono"
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  );

  const footer = canManage ? (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">SLA targets apply to new incidents only.</p>
      <Button type="button" disabled={pending} onClick={submit}>
        {pending && <Loader2 aria-hidden="true" className="mr-1.5 h-4 w-4 animate-spin" />}
        {pending ? 'Saving…' : 'Save SLA policy'}
      </Button>
    </div>
  ) : undefined;

  if (embedded) {
    return (
      <div className="space-y-6">
        {content}
        {footer && <div className="border-t border-border pt-4">{footer}</div>}
      </div>
    );
  }

  return (
    <SettingsSection
      title="Incident response SLA"
      description="Acknowledgement and resolution targets, with optional overrides per priority."
      action={
        <>
          {isService && (
            <Badge variant={inherit ? 'secondary' : 'info'} size="sm">
              {inherit ? 'Workspace SLA' : 'Custom SLA'}
            </Badge>
          )}
          <Badge variant="outline" size="sm" className="font-mono">
            v{version}
          </Badge>
        </>
      }
      contentClassName="py-4 md:py-5"
      footer={footer}
    >
      {content}
    </SettingsSection>
  );
}
