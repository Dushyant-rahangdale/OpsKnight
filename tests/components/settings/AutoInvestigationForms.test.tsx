import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  saveAutoInvestigationPolicyAction: vi.fn(async () => ({
    ok: true,
    message: 'Saved (revision 2).',
  })),
  simulateAutoInvestigationPolicyAction: vi.fn(async () => ({
    ok: true,
    message: 'Simulated.',
    simulation: {
      days: 7,
      incidents: 12,
      truncated: false,
      rules: [
        {
          scopeKey: 'WORKSPACE',
          ruleId: 'high',
          label: 'High urgency',
          depth: 'INVESTIGATE',
          matched: 4,
          estimatedUsd: 0.96,
        },
      ],
      byDepth: { NONE: 0, EVIDENCE: 0, SUMMARY: 0, INVESTIGATE: 4, ESCALATING: 0 },
      unmatched: 8,
      outOfScope: 0,
      estimatedUsd: 0.96,
      microsPerToken: 6,
    },
  })),
  deleteAutoInvestigationPolicyAction: vi.fn(async () => ({ ok: true, message: 'Removed.' })),
  saveTelemetryBindingAction: vi.fn(async () => ({ ok: true, message: 'Binding saved.' })),
  deleteTelemetryBindingAction: vi.fn(async () => ({ ok: true, message: 'Binding removed.' })),
  testTelemetryBindingsAction: vi.fn(async () => ({ ok: true, message: '' })),
  discoverTelemetryBindingsAction: vi.fn(async () => ({
    ok: true,
    message: 'No new suggestions.',
  })),
}));
vi.mock('@/app/(app)/settings/intelligence/ai/auto-investigation-actions', () => actions);

import {
  AutoInvestigationPolicyEditor,
  TelemetryBindingForm,
} from '@/components/settings/AutoInvestigationForms';
import { EvidencePackView } from '@/components/incident/intelligence/EvidencePackView';
import type { EvidencePack } from '@/lib/intelligence/auto-investigation/evidence';

const formOf = (mock: { mock: { calls: unknown[][] } }) =>
  (mock.mock.calls.at(-1) as unknown as [unknown, FormData])[1];

const TEMPLATES = [
  {
    id: 'evidence-only',
    label: 'Evidence only (no AI)',
    description: 'No model.',
    json: '{\n  "rules": [{ "id": "all", "label": "All", "action": { "depth": "EVIDENCE" } }]\n}',
  },
];

describe('auto-investigation policy editor', () => {
  it('fills a template, saves the scope with its revision and simulates before saving', async () => {
    render(
      <AutoInvestigationPolicyEditor
        scopeKey="WORKSPACE"
        canManage
        canInherit={false}
        templates={TEMPLATES}
        value={{ mode: 'SHADOW', inheritParent: true, definition: '{"rules":[]}', revision: 1 }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Evidence only (no AI)' }));
    expect((screen.getByLabelText(/Rules \(JSON/) as HTMLTextAreaElement).value).toContain(
      'EVIDENCE'
    );
    fireEvent.click(screen.getByRole('radio', { name: 'On' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(actions.saveAutoInvestigationPolicyAction).toHaveBeenCalledTimes(1));
    const form = formOf(actions.saveAutoInvestigationPolicyAction);
    expect(form.get('scopeKey')).toBe('WORKSPACE');
    expect(form.get('expectedRevision')).toBe('1');
    expect(form.get('mode')).toBe('ON');
    expect(String(form.get('definition'))).toContain('"depth": "EVIDENCE"');
    expect(await screen.findByText('Saved (revision 2).')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Simulate' }));
    expect(await screen.findByText('High urgency')).toBeInTheDocument();
    expect(screen.getByText('$0.96', { selector: 'span' })).toBeInTheDocument();
  });

  it('blocks saving invalid JSON and is read-only without manage rights', () => {
    const { unmount } = render(
      <AutoInvestigationPolicyEditor
        scopeKey="SERVICE:svc1"
        canManage
        canInherit
        templates={[]}
        value={null}
      />
    );
    fireEvent.change(screen.getByLabelText(/Rules \(JSON/), { target: { value: '{ nope: [' } });
    expect(screen.getByText('Not valid JSON or YAML yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Fall back to the parent scope/ })).toBeChecked();
    unmount();
    render(
      <AutoInvestigationPolicyEditor
        scopeKey="WORKSPACE"
        canManage={false}
        canInherit={false}
        templates={TEMPLATES}
        value={null}
      />
    );
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Evidence only (no AI)' })).toBeNull();
  });
});

describe('telemetry binding form', () => {
  it('sends the selector fields and accepts a suggestion', async () => {
    render(
      <TelemetryBindingForm
        serviceId="svc1"
        canManage
        connections={[{ id: 'c1', label: 'Datadog (Datadog)' }]}
        value={{
          id: 'b1',
          connectionId: 'c1',
          environment: '',
          service: 'checkout',
          env: '',
          matchers: '',
          entity: '',
          recipes: '',
          enabled: true,
          revision: 1,
          reviewed: false,
        }}
      />
    );
    fireEvent.change(screen.getByLabelText(/Vendor environment/), { target: { value: 'prod' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept suggestion' }));
    await waitFor(() => expect(actions.saveTelemetryBindingAction).toHaveBeenCalledTimes(1));
    const form = formOf(actions.saveTelemetryBindingAction);
    expect(Object.fromEntries(form.entries())).toMatchObject({
      serviceId: 'svc1',
      id: 'b1',
      connectionId: 'c1',
      service: 'checkout',
      env: 'prod',
      expectedRevision: '1',
      enabled: 'on',
    });
    expect(screen.getByRole('button', { name: 'Dismiss suggestion' })).toBeInTheDocument();
  });
});

describe('evidence pack view', () => {
  it('shows metric deltas, summaries and what could not be read', () => {
    const pack: EvidencePack = {
      v: 1,
      generatedAt: '2026-12-01T10:00:00.000Z',
      window: { start: '2026-12-01T09:30:00.000Z', end: '2026-12-01T10:00:00.000Z' },
      baselineWindow: null,
      resolution: { service: 'checkout', env: 'prod', entity: null, source: 'DATADOG' },
      sections: [
        {
          recipeId: 'errors',
          signal: 'golden',
          label: 'Request errors (Datadog)',
          connection: { id: 'c1', name: 'Datadog', kind: 'DATADOG' },
          binding: 'INFERRED',
          status: 'ok',
          metric: { mean: 20, last: 20, max: 20, baselineMean: 5, deltaPct: 300 },
          summary: 'mean 20',
        },
        {
          recipeId: 'error-logs',
          signal: 'logs',
          label: 'Error logs (Datadog)',
          connection: { id: 'c1', name: 'Datadog', kind: 'DATADOG' },
          binding: 'MANUAL',
          status: 'ok',
          summary: '2× timeout calling payments',
        },
      ],
      missing: [{ reason: 'UNSUPPORTED', detail: 'Erroring spans (Datadog): UNSUPPORTED' }],
      digest: 'x',
    };
    render(<EvidencePackView pack={pack} />);
    expect(screen.getByText('+300% vs last week', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/from the alert/)).toBeInTheDocument();
    expect(screen.getByText('2× timeout calling payments')).toBeInTheDocument();
    expect(screen.getByText('Erroring spans (Datadog): UNSUPPORTED')).toBeInTheDocument();
  });
});
