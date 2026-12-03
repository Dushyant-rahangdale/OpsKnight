import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  teamFindUnique: vi.fn(),
  userFindMany: vi.fn(),
  attemptFindFirst: vi.fn(),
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
    escalationStepAttempt: { findFirst: mocks.attemptFindFirst },
  },
}));
vi.mock('@/lib/escalation/responder-page', () => ({
  privateIncidentNonReaders: mocks.nonReaders,
}));
vi.mock('@/lib/escalation/notification-intents', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/escalation/notification-intents')>()),
  planEscalationNotificationIntents: mocks.planIntents,
}));

import {
  escalationExhaustedRecipients,
  escalationExhaustedTimelineMessage,
  escalationRunPaged,
  escalationRunTriedToPage,
  planEscalationExhaustedAlert,
} from '@/lib/escalation/exhausted-alert';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userFindMany.mockResolvedValue([{ id: 'admin-1', name: 'Org Admin' }]);
  mocks.planIntents.mockImplementation(async input => ({ eventKey: input.eventKey, intents: [] }));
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

  it('emails nobody when no lead can open it, never the org admins', async () => {
    mocks.nonReaders.mockResolvedValue(['lead', 'owner']);
    const result = await planEscalationExhaustedAlert(input);
    expect(mocks.planIntents).not.toHaveBeenCalled();
    expect(mocks.userFindMany).not.toHaveBeenCalled();
    expect(result.notifications.intents).toEqual([]);
    expect(result.timelineMessage).toContain('cannot open this private incident');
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

  it('returns nobody with no team or nobody in a lead role (no org-admin fallback)', async () => {
    mocks.teamFindUnique.mockResolvedValue({ teamLead: null, members: [] });
    await expect(escalationExhaustedRecipients('team-1')).resolves.toEqual([]);
    await expect(escalationExhaustedRecipients(null)).resolves.toEqual([]);
    expect(mocks.userFindMany).not.toHaveBeenCalled();
  });

  it('caps the recipients at 50', async () => {
    mocks.teamFindUnique.mockResolvedValue({
      teamLead: { id: 'lead', name: 'Lead', status: 'ACTIVE' },
      members: Array.from({ length: 50 }, (_, i) => ({ user: { id: `m${i}`, name: `M${i}` } })),
    });
    await expect(escalationExhaustedRecipients('team-1')).resolves.toHaveLength(50);
  });
});

describe('the alert itself', () => {
  it('says why the run ended and who was told', () => {
    expect(escalationExhaustedTimelineMessage('COMPLETED', [], true, true)).toBe(
      'Escalation ran out with nobody acknowledging. The team lead and owners cannot open this private incident, so nobody was alerted.'
    );
    expect(escalationExhaustedTimelineMessage('FAILED', ['A', 'B'])).toBe(
      'Escalation failed with nobody acknowledging. Alerted A, B.'
    );
    expect(escalationExhaustedTimelineMessage('COMPLETED', ['A'])).toBe(
      'Escalation policy exhausted with nobody acknowledging. Alerted A.'
    );
    expect(escalationExhaustedTimelineMessage('COMPLETED', [], false)).toBe(
      'Escalation ran out with nobody acknowledging. No team lead or owner to alert — assign this service to a team.'
    );
    expect(escalationExhaustedTimelineMessage('COMPLETED', [], true)).toBe(
      "Escalation ran out with nobody acknowledging. No team lead or owner to alert — give the service's team a lead or owner."
    );
  });

  it('is keyed on incident and generation, by email, with its own in-app title', async () => {
    mocks.teamFindUnique.mockResolvedValue({
      teamLead: { id: 'lead', name: 'Lead', status: 'ACTIVE' },
      members: [],
    });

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
        recipients: ['lead'],
        stepChannels: ['EMAIL'],
        eventKey: 'ESCALATION_EXHAUSTED:inc-1:7',
        generation: 7,
      })
    );
    expect(alert.notifications.inAppTitle).toBe('Escalation Exhausted');
    expect(alert.timelineMessage).toMatch(/Alerted Lead\.$/);
  });

  it('with no team, emails nobody and tells only the active assignee in-app', async () => {
    const incident = {
      id: 'inc-1',
      title: 'DB down',
      urgency: 'HIGH' as const,
      createdAt: new Date(),
      service: { teamId: null },
      assigneeId: 'owner-1',
      assignee: { status: 'ACTIVE' },
    };
    const alert = await planEscalationExhaustedAlert({
      incident,
      generation: 3,
      stepIndex: 1,
      status: 'COMPLETED',
    });
    expect(mocks.planIntents).not.toHaveBeenCalled();
    expect(mocks.userFindMany).not.toHaveBeenCalled();
    expect(alert.notifications.intents).toEqual([]);
    expect(alert.notifications.inAppUserIds).toEqual(['owner-1']);
    expect(alert.notifications.eventKey).toBe('ESCALATION_EXHAUSTED:inc-1:3');
    expect(alert.timelineMessage).toBe(
      'Escalation ran out with nobody acknowledging. No team lead or owner to alert — assign this service to a team.'
    );

    const unassigned = await planEscalationExhaustedAlert({
      incident: { ...incident, assigneeId: null, assignee: null },
      generation: 3,
      stepIndex: 1,
      status: 'COMPLETED',
    });
    expect(unassigned.notifications.inAppUserIds).toEqual([]);
  });
});

describe('whether the run paged anyone', () => {
  it('counts only NOTIFIED attempts of this generation as a page', async () => {
    mocks.attemptFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ stepIndex: 0 });
    await expect(escalationRunPaged('inc-1', 4)).resolves.toBe(false);
    await expect(escalationRunPaged('inc-1', 4)).resolves.toBe(true);
    expect(mocks.attemptFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { incidentId: 'inc-1', generation: 4, OR: [{ outcome: 'NOTIFIED' }] },
      })
    );
  });

  it('counts a high-urgency page that reached nobody, but not a held low-urgency one', async () => {
    mocks.attemptFindFirst.mockResolvedValue(null);
    await escalationRunPaged('inc-1', 4, 'HIGH');
    expect(mocks.attemptFindFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          incidentId: 'inc-1',
          generation: 4,
          OR: [{ outcome: 'NOTIFIED' }, { outcome: 'FAILED', skipReason: 'NO_CONTACT_METHOD' }],
        },
      })
    );
    await escalationRunPaged('inc-1', 4, 'LOW');
    expect(mocks.attemptFindFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { incidentId: 'inc-1', generation: 4, OR: [{ outcome: 'NOTIFIED' }] },
      })
    );
  });

  it('does not count steps that only skipped on their conditions as a try', async () => {
    mocks.attemptFindFirst.mockResolvedValue(null);
    await expect(escalationRunTriedToPage('inc-1', 4)).resolves.toBe(false);
    expect(mocks.attemptFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          incidentId: 'inc-1',
          generation: 4,
          OR: [{ skipReason: null }, { skipReason: { not: 'CONDITIONS_NOT_MATCHED' } }],
        }),
      })
    );
  });
});

describe('one email per person per run', () => {
  it("collapses a lead's repeating personal rule steps into one immediate email", async () => {
    mocks.teamFindUnique.mockResolvedValue({
      teamLead: { id: 'lead', name: 'Lead', status: 'ACTIVE' },
      members: [{ user: { id: 'lead', name: 'Lead' } }],
    });
    const intent = (delay: number) => ({
      notificationId: `n-${delay}`,
      userId: 'lead',
      channel: 'EMAIL',
      recipientAddress: 'lead@example.com',
      ...(delay > 0
        ? {
            eventKey: `ESCALATION_EXHAUSTED:inc-1:7:rule:EMAIL:${delay}`,
            scheduledAt: new Date(),
            ruleDelayMinutes: delay,
          }
        : {}),
    });
    mocks.planIntents.mockImplementation(async input => ({
      eventKey: input.eventKey,
      intents: [intent(0), intent(1)],
    }));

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

    expect(alert.notifications.intents).toEqual([
      {
        notificationId: 'n-0',
        userId: 'lead',
        channel: 'EMAIL',
        recipientAddress: 'lead@example.com',
      },
    ]);
  });
});
