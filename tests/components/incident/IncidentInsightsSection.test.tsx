import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const loader = vi.hoisted(() => ({
  insights: vi.fn(),
  actor: vi.fn(),
  connections: vi.fn(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/intelligence/incident-ux/strip', async () => {
  const actual = await vi.importActual<typeof import('@/lib/intelligence/incident-ux/strip')>(
    '@/lib/intelligence/incident-ux/strip'
  );
  return { ...actual, incidentInsightsForRequest: loader.insights };
});
vi.mock('@/lib/rbac', () => ({ getCurrentAuthorizationActor: loader.actor }));
vi.mock('@/lib/intelligence/connectors/service', () => ({
  listEligibleConnections: loader.connections,
}));
vi.mock('@/app/(app)/incidents/[id]/triage-actions', () => ({ decideTriage: vi.fn() }));
vi.mock('@/app/(app)/incidents/[id]/intelligence-actions', () => ({
  rateSimilarIncident: vi.fn(),
  decideRelatedIncident: vi.fn(),
  markIncidentRelated: vi.fn(),
  summarizeIncidentAction: vi.fn(),
}));
vi.mock('@/app/(app)/incidents/[id]/noise-actions', () => ({
  reverseIncidentNoiseDecision: vi.fn(),
  postSummaryAsNoteAction: vi.fn(),
}));
vi.mock('@/components/incident/IncidentRecurrence', () => ({ default: () => null }));
vi.mock('@/components/squire/SquireMarkdown', () => ({
  default: ({ text }: { text: string }) => <p>{text}</p>,
}));
vi.mock('@/components/incident/intelligence/InsightsInspectorHost', () => ({
  default: () => null,
}));

import IncidentInsights from '@/components/incident/intelligence/IncidentInsights';
import type { IncidentInsights as Insights } from '@/lib/intelligence/incident-ux/strip';
import { busyInsights, quietInsights } from '../../helpers/incident-insights-fixture';

const at = new Date('2026-11-01T10:00:00Z');
const admin = { role: 'ADMIN', status: 'ACTIVE', teamIds: [] };
const responder = { role: 'RESPONDER', status: 'ACTIVE', teamIds: [] };

beforeEach(() => {
  vi.clearAllMocks();
  loader.actor.mockResolvedValue(admin);
  loader.connections.mockResolvedValue([{ id: 'c1' }]);
});

const renderSection = async (insights: Insights) => {
  loader.insights.mockResolvedValue(insights);
  return render(<>{await IncidentInsights({ incidentId: 'inc-1', variant: 'card' })}</>);
};
const section = () => screen.getByRole('region', { name: 'Insights' });
const decision = (outcome: string) => ({
  createdAt: at,
  completedAt: outcome === 'RUNNING' ? null : at,
  mode: 'ON',
  trigger: 'CREATED',
  depth: 'INVESTIGATE',
  ranDepth: 'INVESTIGATE',
  outcome,
  ruleId: null,
  scopeKey: 'workspace',
  costMicros: 0,
  linkedIncidentId: null,
  feedback: null,
});
const proactive = (extra: object) => ({
  briefing: null,
  nudge: null,
  postmortemDraft: null,
  ...extra,
});

describe('Insights section (desktop)', () => {
  it('AI on with an investigation: the answer first, the chips below, one summary button', async () => {
    await renderSection(
      busyInsights({
        proactive: proactive({
          investigation: {
            createdAt: at,
            updatedAt: at,
            partial: false,
            answer: 'Upstream payments returned 503 after 3 retries.',
            citations: [],
            revision: 1,
            updates: [],
          },
        }) as Insights['proactive'],
      })
    );
    const card = section();
    expect(within(card).getByText('Pip investigated this')).toBeInTheDocument();
    expect(within(card).getByText(/Upstream payments returned 503/)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /See full investigation/ })).toHaveAttribute(
      'href',
      '?insights=briefing'
    );
    expect(within(card).getByRole('button', { name: 'Summarise for stakeholders' })).toBeVisible();
    expect(within(card).getByRole('navigation', { name: 'Incident insights' })).toBeInTheDocument();
    // There is already an answer, so the connections were never asked about.
    expect(loader.connections).not.toHaveBeenCalled();
    expect(within(card).queryByText(/has nothing to read yet/)).toBeNull();
  });

  it('AI on, no connection, nothing written: one compact row and a one-line hint with the admin link', async () => {
    loader.connections.mockResolvedValue([]);
    await renderSection(quietInsights({ ai: { summaryEnabled: true } }));
    const card = section();
    expect(within(card).getByText(/Pip has nothing to read yet/)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Add a connection →' })).toHaveAttribute(
      'href',
      '/settings/intelligence/ai#connections'
    );
    expect(within(card).queryByText(/investigat/i)).toBeNull();
  });

  it('tells someone who cannot add connections to ask an administrator', async () => {
    loader.actor.mockResolvedValue(responder);
    loader.connections.mockResolvedValue([]);
    await renderSection(quietInsights({ ai: { summaryEnabled: true } }));
    expect(within(section()).getByText(/Ask an administrator to add one/)).toBeInTheDocument();
    expect(within(section()).queryByRole('link', { name: /Add a connection/ })).toBeNull();
  });

  it('shows a running and a failed investigation without any answer text', async () => {
    const { unmount } = await renderSection(
      quietInsights({
        ai: { summaryEnabled: true },
        proactive: proactive({
          autoInvestigation: { evidence: null, decisions: [decision('RUNNING')] },
        }) as Insights['proactive'],
      })
    );
    expect(within(section()).getByText('Pip is investigating')).toBeInTheDocument();
    unmount();
    const failedView = await renderSection(
      quietInsights({
        ai: { summaryEnabled: true },
        proactive: proactive({
          autoInvestigation: {
            evidence: null,
            decisions: [decision('EVIDENCE_ONLY:INVESTIGATION_UNAVAILABLE')],
          },
        }) as Insights['proactive'],
      })
    );
    expect(within(section()).getByText('Pip couldn’t finish')).toBeInTheDocument();
    expect(within(section()).getByRole('link', { name: /See evidence/ })).toBeInTheDocument();
    expect(within(section()).getByRole('button', { name: 'Re-run investigation' })).toBeInTheDocument();
    failedView.unmount();
    loader.actor.mockResolvedValue(responder);
    await renderSection(
      quietInsights({
        ai: { summaryEnabled: true },
        proactive: proactive({
          autoInvestigation: {
            evidence: null,
            decisions: [decision('EVIDENCE_ONLY:INVESTIGATION_UNAVAILABLE')],
          },
        }) as Insights['proactive'],
      })
    );
    expect(within(section()).queryByRole('button', { name: 'Re-run investigation' })).toBeNull();
  });

  it('withholds Re-run investigation when no applicable investigation policy exists even for ADMIN', async () => {
    await renderSection(
      quietInsights({
        canManage: true,
        canRerunInvestigation: false,
        ai: { summaryEnabled: true },
        proactive: proactive({
          autoInvestigation: {
            evidence: null,
            decisions: [decision('EVIDENCE_ONLY:INVESTIGATION_UNAVAILABLE')],
          },
        }) as Insights['proactive'],
      })
    );
    expect(within(section()).queryByRole('button', { name: 'Re-run investigation' })).toBeNull();
  });

  it('AI off: only the chips, no assistant block, no summary button, no connection hint', async () => {
    loader.connections.mockResolvedValue([]);
    await renderSection(busyInsights({ ai: { summaryEnabled: false } }));
    const card = section();
    expect(within(card).getByRole('navigation', { name: 'Incident insights' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Summarise/ })).toBeNull();
    expect(within(card).queryByText(/written with AI/)).toBeNull();
    expect(within(card).queryByText(/nothing to read yet/)).toBeNull();
    expect(loader.connections).not.toHaveBeenCalled();
  });

  it('is replaced by the state note while intelligence is only watching', async () => {
    await renderSection(quietInsights({ mode: 'SHADOW', ai: { summaryEnabled: true } }));
    expect(screen.queryByRole('region', { name: 'Insights' })).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent('Intelligence is watching this incident');
  });
});
