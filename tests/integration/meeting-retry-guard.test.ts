import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  requestMeetingProvision,
  executeMeetingProvision,
  getIncidentMeeting,
} from '@/lib/incident-collaboration/meeting-store';
import { collaborationProviderHarness } from '../helpers/collaboration-provider-harness';
import {
  createTestService,
  createTestIncident,
  resetDatabase,
  testPrisma,
} from '../helpers/test-db';

const describeIfRealDB =
  process.env.VITEST_USE_REAL_DB === '1' || process.env.CI ? describe : describe.skip;

describeIfRealDB('meeting RETRY guard (Postgres)', () => {
  beforeEach(async () => {
    await resetDatabase();
    collaborationProviderHarness.install();
    collaborationProviderHarness.reset();
    await testPrisma.microsoftTeamsConfig.upsert({
      where: { id: 'default' },
      update: { enabled: true, defaultMeetingOrganizerUpn: 'organizer@example.com' },
      create: {
        id: 'default',
        enabled: true,
        tenantId: 'mock-tenant-id',
        clientId: 'mock-client-id',
        clientSecret: 'mock-client-secret',
        defaultMeetingOrganizerUpn: 'organizer@example.com',
      },
    });
  });

  afterEach(() => collaborationProviderHarness.reset());
  afterAll(async () => {
    collaborationProviderHarness.restore();
    await testPrisma.$disconnect();
  });

  it('does not start a new generation when RETRY targets a READY or PROVISIONING meeting', async () => {
    const service = await createTestService('Retry Guard Service');
    const incident = await createTestIncident('Retry Guard Incident', service.id);
    const base = {
      incidentId: incident.id,
      provider: 'MICROSOFT_TEAMS' as const,
      incidentTitle: incident.title,
    };

    await requestMeetingProvision(base);
    const provisioning = await requestMeetingProvision({ ...base, forceRetry: true });
    expect(provisioning.generation).toBe(1);

    const row = await testPrisma.incidentMeeting.findUniqueOrThrow({
      where: { incidentId_generation: { incidentId: incident.id, generation: 1 } },
    });
    await executeMeetingProvision({
      ...base,
      provisioningToken: row.provisioningToken!,
      generation: 1,
    });

    const ready = await requestMeetingProvision({ ...base, forceRetry: true });
    expect(ready.generation).toBe(1);
    expect(ready.state).toBe('READY');
    expect(await testPrisma.incidentMeeting.count({ where: { incidentId: incident.id } })).toBe(1);
  });

  it('returns no meeting once the row is gone instead of a stale cached view', async () => {
    const service = await createTestService('Stale Cache Service');
    const incident = await createTestIncident('Stale Cache Incident', service.id);
    await requestMeetingProvision({
      incidentId: incident.id,
      provider: 'MICROSOFT_TEAMS',
      incidentTitle: incident.title,
    });
    expect(await getIncidentMeeting(incident.id)).not.toBeNull();
    await testPrisma.incidentMeeting.deleteMany({ where: { incidentId: incident.id } });
    expect(await getIncidentMeeting(incident.id)).toBeNull();
  });
});
