'use client';

import { useActionState, useId, useState } from 'react';
import {
  deleteAutoInvestigationPolicyAction,
  deleteTelemetryBindingAction,
  discoverTelemetryBindingsAction,
  saveAutoInvestigationPolicyAction,
  saveTelemetryBindingAction,
  simulateAutoInvestigationPolicyAction,
  testTelemetryBindingsAction,
  type AutoInvestigationActionState,
} from '@/app/(app)/settings/intelligence/ai/auto-investigation-actions';
import { Button } from '@/components/ui/shadcn/button';
import { ActionMessage as Status } from '@/components/settings/form-kit';
import { EvidencePackView } from '@/components/incident/intelligence/EvidencePackView';
import type { SimulationResult } from '@/lib/intelligence/auto-investigation/simulate';

const initial: AutoInvestigationActionState = { ok: false, message: '' };

export interface PolicyEditorValue {
  mode: 'OFF' | 'SHADOW' | 'ON';
  inheritParent: boolean;
  /** Pretty-printed definition JSON. */
  definition: string;
  revision: number;
}

const MODES = [
  { value: 'OFF', label: 'Off', help: 'Nothing runs for this scope (and nothing inherits).' },
  {
    value: 'SHADOW',
    label: 'Shadow',
    help: 'Rules are evaluated and recorded as “would have run”, with the estimated cost. Nothing runs.',
  },
  { value: 'ON', label: 'On', help: 'Matching incidents are investigated as each rule says.' },
] as const;

/**
 * One scope's auto-investigation policy: mode, inheritance and the ordered rules as JSON (the same JSON is the
 * export/import format). Simulate replays recent incidents before anything is saved.
 */
export function AutoInvestigationPolicyEditor({
  scopeKey,
  value,
  canManage,
  templates,
  canInherit,
}: {
  scopeKey: string;
  value: PolicyEditorValue | null;
  canManage: boolean;
  templates: ReadonlyArray<{ id: string; label: string; description: string; json: string }>;
  /** The workspace has no parent scope. */
  canInherit: boolean;
}) {
  const [saveState, save, saving] = useActionState(saveAutoInvestigationPolicyAction, initial);
  const [simState, simulate, simulating] = useActionState(
    simulateAutoInvestigationPolicyAction,
    initial
  );
  const [deleteState, remove, removing] = useActionState(
    deleteAutoInvestigationPolicyAction,
    initial
  );
  const [definition, setDefinition] = useState(value?.definition ?? '{\n  "rules": []\n}');
  const [mode, setMode] = useState<PolicyEditorValue['mode']>(value?.mode ?? 'SHADOW');
  const id = useId();
  const disabled = !canManage || saving || simulating;
  const jsonError = (() => {
    try {
      JSON.parse(definition);
      return null;
    } catch {
      return 'Not valid JSON yet.';
    }
  })();
  return (
    <div className="space-y-3 py-3">
      <form className="space-y-3">
        <input type="hidden" name="scopeKey" value={scopeKey} />
        <input type="hidden" name="expectedRevision" value={value?.revision ?? 0} />
        <fieldset className="space-y-1" disabled={disabled}>
          <legend className="text-sm font-medium">Mode</legend>
          <div className="flex flex-wrap gap-4">
            {MODES.map(option => (
              <label key={option.value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="mode"
                  value={option.value}
                  checked={mode === option.value}
                  onChange={() => setMode(option.value)}
                />
                {option.label}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {MODES.find(option => option.value === mode)?.help}
          </p>
        </fieldset>
        {canInherit ? (
          <label htmlFor={`${id}-inherit`} className="flex items-start gap-2 text-sm">
            <input
              id={`${id}-inherit`}
              type="checkbox"
              name="inheritParent"
              defaultChecked={value?.inheritParent ?? true}
              disabled={disabled}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">Fall back to the parent scope</span>
              <span className="block text-muted-foreground">
                When no rule here matches, the team’s and then the workspace’s rules apply.
              </span>
            </span>
          </label>
        ) : (
          <input type="hidden" name="inheritParent" value="on" />
        )}
        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`${id}-definition`} className="text-sm font-medium">
              Rules (JSON, first match wins)
            </label>
            {canManage && templates.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {templates.map(template => (
                  <Button
                    key={template.id}
                    type="button"
                    size="sm"
                    variant="outline"
                    title={template.description}
                    onClick={() => setDefinition(template.json)}
                  >
                    {template.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <textarea
            id={`${id}-definition`}
            name="definition"
            value={definition}
            onChange={event => setDefinition(event.target.value)}
            readOnly={!canManage}
            spellCheck={false}
            rows={14}
            aria-invalid={Boolean(jsonError)}
            className="w-full rounded-md border border-input bg-background p-3 font-mono text-xs"
          />
          {jsonError && <p className="text-xs text-destructive">{jsonError}</p>}
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              formAction={save}
              size="sm"
              disabled={disabled || Boolean(jsonError)}
            >
              {saving ? 'Saving…' : 'Save'}
            </Button>
            <label className="flex items-center gap-2 text-sm">
              Replay the last
              <select
                name="days"
                defaultValue="7"
                className="rounded-md border border-input bg-background px-2 py-1"
              >
                {[1, 7, 14, 30].map(days => (
                  <option key={days} value={days}>
                    {days} day{days === 1 ? '' : 's'}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="submit"
              formAction={simulate}
              size="sm"
              variant="outline"
              disabled={disabled || Boolean(jsonError)}
            >
              {simulating ? 'Simulating…' : 'Simulate'}
            </Button>
          </div>
        )}
        <Status state={saveState} />
        <Status state={simState.ok ? { ok: true, message: '' } : simState} />
      </form>
      {simState.simulation && <SimulationTable result={simState.simulation} />}
      {canManage && value && scopeKey !== 'WORKSPACE' && (
        <form action={remove} className="flex items-center gap-2">
          <input type="hidden" name="scopeKey" value={scopeKey} />
          <input type="hidden" name="expectedRevision" value={value.revision} />
          <Button type="submit" size="sm" variant="outline" disabled={removing}>
            {removing ? 'Removing…' : 'Remove this policy'}
          </Button>
          <Status state={deleteState} />
        </form>
      )}
    </div>
  );
}

const DEPTH_LABEL: Record<string, string> = {
  NONE: 'Nothing',
  EVIDENCE: 'Evidence only',
  SUMMARY: 'Summary',
  INVESTIGATE: 'Investigate',
  ESCALATING: 'Summary, then investigate',
};

export function SimulationTable({ result }: { result: SimulationResult }) {
  return (
    <div className="space-y-2 rounded-md border border-border p-3 text-sm" role="status">
      <p>
        {result.incidents} incident{result.incidents === 1 ? '' : 's'} in the last {result.days} day
        {result.days === 1 ? '' : 's'}
        {result.truncated ? ' (newest 2,000 only)' : ''}: {result.unmatched} matched no rule,{' '}
        {result.outOfScope} belong to other scopes. Estimated model spend{' '}
        <span className="font-medium">${result.estimatedUsd.toFixed(2)}</span>.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Rule</th>
              <th className="py-1 pr-3 font-medium">Scope</th>
              <th className="py-1 pr-3 font-medium">Depth</th>
              <th className="py-1 pr-3 text-right font-medium">Incidents</th>
              <th className="py-1 text-right font-medium">Est. spend</th>
            </tr>
          </thead>
          <tbody>
            {result.rules.map(rule => (
              <tr key={`${rule.scopeKey}:${rule.ruleId}`} className="border-t border-border">
                <td className="py-1 pr-3">{rule.label}</td>
                <td className="py-1 pr-3 text-muted-foreground">{rule.scopeKey}</td>
                <td className="py-1 pr-3">{DEPTH_LABEL[rule.depth] ?? rule.depth}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{rule.matched}</td>
                <td className="py-1 text-right tabular-nums">${rule.estimatedUsd.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export interface BindingFormValue {
  id: string;
  connectionId: string;
  environment: string;
  service: string;
  env: string;
  matchers: string;
  entity: string;
  recipes: string;
  enabled: boolean;
  revision: number;
  reviewed: boolean;
}

/** Adds or edits one binding; saving a discovered suggestion accepts it. */
export function TelemetryBindingForm({
  serviceId,
  connections,
  value,
  canManage,
}: {
  serviceId: string;
  connections: ReadonlyArray<{ id: string; label: string }>;
  value: BindingFormValue | null;
  canManage: boolean;
}) {
  const [state, action, pending] = useActionState(saveTelemetryBindingAction, initial);
  const [removeState, remove, removing] = useActionState(deleteTelemetryBindingAction, initial);
  const id = useId();
  const disabled = !canManage || pending;
  const field = (name: keyof BindingFormValue, label: string, hint: string, placeholder = '') => (
    <label htmlFor={`${id}-${name}`} className="space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      <input
        id={`${id}-${name}`}
        name={name}
        // eslint-disable-next-line security/detect-object-injection -- name is a key of the closed form type
        defaultValue={(value?.[name] as string | undefined) ?? ''}
        placeholder={placeholder}
        disabled={disabled}
        className="w-full rounded-md border border-input bg-background px-2 py-1.5 font-mono text-xs"
      />
      <span className="block text-xs text-muted-foreground">{hint}</span>
    </label>
  );
  return (
    <div className="space-y-2 py-3">
      <form action={action} className="space-y-3">
        <input type="hidden" name="serviceId" value={serviceId} />
        {value && <input type="hidden" name="id" value={value.id} />}
        <input type="hidden" name="expectedRevision" value={value?.revision ?? 0} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label htmlFor={`${id}-connection`} className="space-y-1 text-sm">
            <span className="font-medium">Connection</span>
            <select
              id={`${id}-connection`}
              name="connectionId"
              defaultValue={value?.connectionId ?? connections[0]?.id}
              disabled={disabled}
              className="w-full rounded-md border border-input bg-background px-2 py-1.5"
            >
              {connections.map(connection => (
                <option key={connection.id} value={connection.id}>
                  {connection.label}
                </option>
              ))}
            </select>
          </label>
          {field('environment', 'Applies to environment', 'Blank = every environment.', 'prod')}
          {field(
            'service',
            'Vendor service name',
            'OTel service.name or Datadog service tag. Blank = the alert’s own.',
            'checkout'
          )}
          {field(
            'env',
            'Vendor environment',
            'Blank = the environment the alert names.',
            'production'
          )}
          {field(
            'matchers',
            'Label matchers',
            'Prometheus, Loki and Grafana only.',
            'job="checkout"'
          )}
          {field(
            'entity',
            'Entity id',
            'Uptime Kuma monitor id, New Relic entity GUID, Azure resource id.'
          )}
        </div>
        <label htmlFor={`${id}-recipes`} className="block space-y-1 text-sm">
          <span className="font-medium">Recipe overrides (JSON, optional)</span>
          <textarea
            id={`${id}-recipes`}
            name="recipes"
            defaultValue={value?.recipes ?? ''}
            rows={3}
            disabled={disabled}
            spellCheck={false}
            placeholder='[{"id":"errors","label":"5xx rate","signal":"golden","capability":"metrics","query":"…","baseline":true}]'
            className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
          />
          <span className="block text-xs text-muted-foreground">
            Blank uses the vetted defaults for this kind of connection.
          </span>
        </label>
        <label htmlFor={`${id}-enabled`} className="flex items-center gap-2 text-sm">
          <input
            id={`${id}-enabled`}
            type="checkbox"
            name="enabled"
            defaultChecked={value?.enabled ?? true}
            disabled={disabled}
          />
          Enabled
        </label>
        {canManage && (
          <Button type="submit" size="sm" disabled={pending || connections.length === 0}>
            {pending ? 'Saving…' : value && !value.reviewed ? 'Accept suggestion' : 'Save binding'}
          </Button>
        )}
        <Status state={state} />
      </form>
      {canManage && value && (
        <form action={remove} className="flex items-center gap-2">
          <input type="hidden" name="id" value={value.id} />
          <input type="hidden" name="serviceId" value={serviceId} />
          <input type="hidden" name="expectedRevision" value={value.revision} />
          <Button type="submit" size="sm" variant="outline" disabled={removing}>
            {removing ? 'Removing…' : value.reviewed ? 'Remove' : 'Dismiss suggestion'}
          </Button>
          <Status state={removeState} />
        </form>
      )}
    </div>
  );
}

export function TestBindingsButton({ serviceId }: { serviceId: string }) {
  const [state, action, pending] = useActionState(testTelemetryBindingsAction, initial);
  return (
    <div className="space-y-3">
      <form action={action}>
        <input type="hidden" name="serviceId" value={serviceId} />
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {pending ? 'Reading…' : 'Test bindings now'}
        </Button>
      </form>
      <Status state={state.evidence ? { ok: true, message: '' } : state} />
      {state.evidence && <EvidencePackView pack={state.evidence} />}
    </div>
  );
}

export function DiscoverBindingsButton() {
  const [state, action, pending] = useActionState(discoverTelemetryBindingsAction, initial);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? 'Looking…' : 'Suggest bindings'}
      </Button>
      <Status state={state} />
    </form>
  );
}
