import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  teamFindUnique: vi.fn(),
  userFindMany: vi.fn(),
  planIntents: vi.fn(),
  incidentFindUnique: vi.fn(),
  nonReaders: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    team: { findUnique: mocks.teamFindUnique },
    user: { findMany: mocks.userFindMany },
    incident: { findUnique: mocks.incidentFindUnique },
  },
}));
vi.mock('@/lib/escalation/responder-page', () => ({
  privateIncidentNonReaders: mocks.nonReaders,
}));
vi.mock('@/lib/escalation/notification-intents', () => ({
  planEscalationNotificationIntents: mocks.planIntents,
}));

import {
  escalationExhaustedRecipients,
  escalationExhaustedTimelineMessage,
  planEscalationExhaustedAlert,
} from '@/lib/escalation/exhausted-alert';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userFindMany.mockResolvedValue([{ id: 'admin-1', name: 'Org Admin' }]);
  mocks.planIntents.mockImplementation(async input => ({ eventKey: input.eventKey }));
  mocks.incidentFindUnique.mockResolvedValue({ visibility: 'PUBLIC' });
  mocks.nonReaders.mockResolvedValue([]);
});

describe('planEscalationExhaustedAlert on a private incident', () => {
  const input = {
    incident: { id: 'inc-1', title: 'Secret', service: { teamId: 'team-1' } } as never,
    generation: 2,
    stepIndex: 1,
    status: 'COMPLETED' as const,
  };
  beforeEach(() => {
    mocks.incidentFindUnique.mockResolvedValue({ visibility: 'PRIVATE' });
    mocks.teamFindUnique.mockResolvedValue({
      teamLead: { id: 'lead', name: 'Lead', status: 'ACTIVE' },
      members: [{ user: { id: 'owner', name: 'Owner' } }],
    });
  });

  it('alerts only the leads who can open it', async () => {
    mocks.nonReaders.mockResolvedValue(['owner']);
    const result = await planEscalationExhaustedAlert(input);
    expect(mocks.planIntents).toHaveBeenCalledWith(
      expect.objectContaining({ recipients: ['lead'] })
    );
    expect(result.timelineMessage).toContain('Alerted Lead.');
  });

  it('falls back to the org admins when no lead can open it', async () => {
    mocks.nonReaders.mockResolvedValue(['lead', 'owner']);
    await planEscalationExhaustedAlert(input);
    expect(mocks.planIntents).toHaveBeenCalledWith(
      expect.objectContaining({ recipients: ['admin-1'] })
    );
  });
});

describe('escalationExhaustedRecipients', () => {
  it('alerts the active team lead plus team owners and admins, once each', async () => {
    mocks.teamFindUnique.mockResolvedValue({
      teamLead: { id: 'lead', name: 'Lead', status: 'ACTIVE' },
      members: [{ user: { id: 'lead', name: 'Lead' } }, { user: { id: 'owner', name: 'Owner' } }],
    });

    await expect(escalationExhaustedRecipients('team-1')).resolves.toEqual([
      { id: 'lead', name: 'Lead' },
      { id: 'owner', name: 'Owner' },
    ]);
    expect(mocks.userFindMany).not.toHaveBeenCalled();
  });

  it('skips a disabled team lead', async () => {
    mocks.teamFindUnique.mockResolvedValue({
      teamLead: { id: 'lead', name: 'Lead', status: 'DISABLED' },
      members: [{ user: { id: 'owner', name: 'Owner' } }],
    });

    await expect(escalationExhaustedRecipients('team-1')).resolves.toEqual([
      { id: 'owner', name: 'Owner' },
    ]);
  });

  it('falls back to org admins with no team or nobody in a lead role', async () => {
    mocks.teamFindUnique.mockResolvedValue({ teamLead: null, members: [] });
    await expect(escalationExhaustedRecipients('team-1')).resolves.toEqual([
      { id: 'admin-1', name: 'Org Admin' },
    ]);
    await expect(escalationExhaustedRecipients(null)).resolves.toEqual([
      { id: 'admin-1', name: 'Org Admin' },
    ]);
    expect(mocks.userFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { role: 'ADMIN', status: 'ACTIVE' }, take: 50 })
    );
  });
});

describe('the alert itself', () => {
  it('says why the run ended and who was told', () => {
    expect(escalationExhaustedTimelineMessage('FAILED', ['A', 'B'])).toBe(
      'Escalation failed with nobody acknowledging. Alerted A, B.'
    );
    expect(escalationExhaustedTimelineMessage('COMPLETED', [])).toBe(
      'Escalation policy exhausted with nobody acknowledging. No team lead or admin to alert.'
    );
  });

  it('is keyed on incident and generation, by email, with its own in-app title', async () => {
    mocks.teamFindUnique.mockResolvedValue({ teamLead: null, members: [] });

    const alert = await planEscalationExhaustedAlert({
      incident: {
        id: 'inc-1',
        title: 'DB down',
        urgency: 'HIGH',
        createdAt: new Date(),
        service: { teamId: 'team-1' },
      },
      generation: 7,
      stepIndex: 2,
      status: 'COMPLETED',
    });

    expect(mocks.planIntents).toHaveBeenCalledWith(
      expect.objectContaining({
        recipients: ['admin-1'],
        stepChannels: ['EMAIL'],
        eventKey: 'ESCALATION_EXHAUSTED:inc-1:7',
        generation: 7,
      })
    );
    expect(alert.notifications.inAppTitle).toBe('Escalation Exhausted');
    expect(alert.timelineMessage).toMatch(/Alerted Org Admin\.$/);
  });
});
