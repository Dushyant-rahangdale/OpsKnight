import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  saveQuickAutoInvestigationAction: vi.fn(async () => ({
    ok: true,
    message: 'On: new incidents are checked automatically (revision 3).',
  })),
  rollbackAutoInvestigationPolicyAction: vi.fn(async () => ({ ok: true, message: 'Restored.' })),
}));
vi.mock('@/app/(app)/settings/intelligence/ai/auto-investigation-actions', () => actions);

import {
  AutoInvestigationPolicyEditor,
  AutoInvestigationQuickSetup,
  TelemetryBindingForm,
} from '@/components/settings/AutoInvestigationForms';
import { EvidencePackView } from '@/components/incident/intelligence/EvidencePackView';
import type { EvidencePack } from '@/lib/intelligence/auto-investigation/evidence';
import { QUICK_DEFAULTS } from '@/lib/intelligence/auto-investigation/contract';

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

describe('auto-investigation simple setup', () => {
  it('turns on with the recommended defaults and sends every choice with the revision', async () => {
    render(<AutoInvestigationQuickSetup value={null} revision={2} customRules={false} canManage />);
    const toggle = screen.getByRole('switch', { name: /Investigate new incidents automatically/ });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(screen.getByRole('radio', { name: /Brief/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(actions.saveQuickAutoInvestigationAction).toHaveBeenCalledTimes(1));
    const form = formOf(actions.saveQuickAutoInvestigationAction);
    expect(form.get('enabled')).toBe('on');
    expect(form.get('depth')).toBe('SUMMARY');
    expect(form.get('incidents')).toBe('ALL');
    expect(form.get('investigateTopPriority')).toBe('on');
    expect(form.get('postToChat')).toBe('on');
    expect(form.get('expectedRevision')).toBe('2');
    expect(await screen.findByText(/checked automatically/)).toBeInTheDocument();
    // The choice survives React's form reset after the action.
    expect(screen.getByRole('switch', { name: /Investigate new incidents/ })).toBeChecked();
  });

  it('runs for all services unless some are picked, and sends the picked ones', async () => {
    render(
      <AutoInvestigationQuickSetup
        value={{ ...QUICK_DEFAULTS, services: ['svc-b'] }}
        revision={3}
        services={[
          { id: 'svc-a', name: 'Checkout' },
          { id: 'svc-b', name: 'Payments' },
        ]}
        customRules={false}
        canManage
      />
    );
    expect(screen.getByRole('radio', { name: 'Only selected services' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Payments' })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Checkout' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(actions.saveQuickAutoInvestigationAction).toHaveBeenCalledTimes(1));
    const form = formOf(actions.saveQuickAutoInvestigationAction);
    expect(form.get('serviceScope')).toBe('SELECTED');
    expect(form.getAll('services')).toEqual(['svc-b', 'svc-a']);
    fireEvent.click(screen.getByRole('radio', { name: 'All services' }));
    expect(screen.queryByRole('group', { name: 'Services to investigate' })).toBeNull();
  });

  it('keeps picks hidden by the search, filters to the selected ones, and stops at 50', () => {
    const many = Array.from({ length: 52 }, (_, index) => ({
      id: `svc-${index}`,
      name: `Service ${String(index).padStart(2, '0')}`,
    }));
    const { container } = render(
      <AutoInvestigationQuickSetup
        value={{ ...QUICK_DEFAULTS, services: many.slice(0, 50).map(service => service.id) }}
        revision={1}
        services={many}
        customRules={false}
        canManage
      />
    );
    const sent = () =>
      [...container.querySelectorAll<HTMLInputElement>('input[name="services"]')].map(
        input => input.value
      );
    expect(screen.getByText(/50 of 50 selected \(limit reached\)/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Service 50' })).toBeDisabled();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search services' }), {
      target: { value: 'Service 51' },
    });
    expect(
      within(screen.getByRole('group', { name: 'Services to investigate' })).getAllByRole(
        'checkbox'
      )
    ).toHaveLength(1);
    expect(sent()).toHaveLength(50);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search services' }), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show selected only' }));
    expect(screen.queryByRole('checkbox', { name: 'Service 51' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Service 00' }));
    expect(sent()).toHaveLength(49);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show selected only' }));
    expect(screen.getByRole('checkbox', { name: 'Service 51' })).toBeEnabled();
  });

  it('warns that saving replaces hand-written rules, and is read-only without manage rights', () => {
    render(<AutoInvestigationQuickSetup value={null} revision={4} customRules canManage={false} />);
    expect(screen.getByText(/Hand-written rules are in use/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getByRole('switch', { name: /Investigate new incidents/ })).toBeDisabled();
  });
});

describe('auto-investigation policy editor', () => {
  it('keeps the chosen mode after a save and offers no Shadow for a new policy', async () => {
    render(
      <AutoInvestigationPolicyEditor
        scopeKey="WORKSPACE"
        canManage
        canInherit={false}
        templates={TEMPLATES}
        value={{ mode: 'OFF', inheritParent: true, definition: '{"rules":[]}', revision: 1 }}
      />
    );
    expect(screen.queryByRole('radio', { name: 'Shadow' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'On' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(actions.saveAutoInvestigationPolicyAction).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('radio', { name: 'On' })).toBeChecked());
    expect(formOf(actions.saveAutoInvestigationPolicyAction).get('mode')).toBe('ON');
  });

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
    expect(screen.getByText(/matched automatically/)).toBeInTheDocument();
    expect(screen.getByText('2× timeout calling payments')).toBeInTheDocument();
    expect(screen.getByText('Erroring spans (Datadog): UNSUPPORTED')).toBeInTheDocument();
  });
});
