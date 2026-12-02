import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  capabilities: { canManageMeeting: true, meeting: { canProvision: true } },
  teamsConfig: { enabled: true, defaultMeetingOrganizerUpn: '' as string | null },
  requestMeetingProvision: vi.fn(),
  resolvePolicy: vi.fn(),
}));

vi.mock('@/lib/rbac', () => ({
  assertCanViewIncident: vi.fn(),
  assertCanManageIncidentMeeting: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    incident: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'inc-1',
        title: 'Outage',
        status: 'OPEN',
        urgency: 'HIGH',
        priority: 'P1',
        visibility: 'PRIVATE',
        serviceId: null,
        service: null,
      }),
    },
    microsoftTeamsConfig: { findUnique: vi.fn(async () => mocks.teamsConfig) },
  },
}));
vi.mock('@/lib/incident-collaboration/capabilities', () => ({
  getIncidentCollaborationCapabilities: vi.fn(async () => mocks.capabilities),
}));
vi.mock('@/lib/incident-collaboration/meeting-store', () => ({
  getIncidentMeeting: vi.fn(),
  closeIncidentMeeting: vi.fn(),
  requestMeetingProvision: (...args: unknown[]) => mocks.requestMeetingProvision(...args),
}));
vi.mock('@/lib/incident-collaboration/policy', () => ({
  getGlobalWarRoomPolicy: vi.fn(),
  getServiceWarRoomPolicy: vi.fn(),
  resolveIncidentCollaborationPolicy: (...args: unknown[]) => mocks.resolvePolicy(...args),
}));

import { POST } from '@/app/api/incidents/[id]/meeting/route';

const call = (body: unknown) =>
  POST(
    new NextRequest('http://x/api/incidents/inc-1/meeting', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: 'inc-1' }) }
  );

describe('POST /api/incidents/[id]/meeting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.capabilities = { canManageMeeting: true, meeting: { canProvision: true } };
    mocks.teamsConfig = { enabled: true, defaultMeetingOrganizerUpn: '' };
    mocks.resolvePolicy.mockReturnValue({
      meeting: { isDisabled: false, effectiveProvider: 'JITSI', isUnavailable: false },
    });
  });

  it('refuses PROVISION when the incident status does not allow a new bridge', async () => {
    mocks.capabilities.meeting.canProvision = false;
    const res = await call({ action: 'PROVISION' });
    expect(res.status).toBe(409);
    expect(mocks.requestMeetingProvision).not.toHaveBeenCalled();
  });

  it('treats Teams as unavailable without an organizer UPN', async () => {
    await call({ action: 'PROVISION' });
    expect(mocks.resolvePolicy.mock.calls[0][0]).toMatchObject({
      isTeamsMeetingAvailable: false,
      availableIntegrations: [],
    });

    mocks.teamsConfig.defaultMeetingOrganizerUpn = 'organizer@example.com';
    await call({ action: 'PROVISION' });
    expect(mocks.resolvePolicy.mock.calls[1][0]).toMatchObject({ isTeamsMeetingAvailable: true });
  });
});
