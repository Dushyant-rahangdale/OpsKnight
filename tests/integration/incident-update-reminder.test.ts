import { beforeEach, describe, expect, it } from 'vitest';
import {
  processIncidentUpdateReminders,
  sendIncidentUpdateReminderIfDue,
} from '@/lib/incidents/update-reminder';
import {
  createTestIncident,
  createTestService,
  createTestStatusPage,
  createTestUser,
  resetDatabase,
  testPrisma as db,
} from '../helpers/test-db';

const describeIfRealDB =
  process.env.VITEST_USE_REAL_DB === '1' || process.env.CI ? describe : describe.skip;

const MINUTE = 60_000;

describeIfRealDB('incident update reminder', { timeout: 60_000 }, () => {
  // Rows are written at the real clock; the sweep runs an hour later against a 30 minute window.
  const now = new Date(Date.now() + 60 * MINUTE);
  const recent = new Date(now.getTime() - 5 * MINUTE);

  beforeEach(async () => {
    await resetDatabase();
  });

  async function setup(
    minutes: number | null = 30,
    incident: Parameters<typeof createTestIncident>[2] = {}
  ) {
    const service = await createTestService('Update reminder', null, {
      updateReminderMinutes: minutes,
    });
    return createTestIncident('Checkout down', service.id, { priority: 'P1', ...incident });
  }

  const reminders = (userId: string) =>
    db.inAppNotification.findMany({ where: { userId, title: 'Incident update due' } });
  const warRoomMessages = (incidentId: string) =>
    db.backgroundJob.findMany({
      where: {
        AND: [
          // War-room effects ride the ordinary-lane dispatch job, carrying the message.
          { payload: { path: ['warRoom', 'message'], string_contains: 'Update due' } },
          { payload: { path: ['incidentId'], equals: incidentId } },
        ],
      },
    });

  it('reminds the commander in-app and in the war room, once per window', async () => {
    const assignee = await createTestUser();
    const commander = await createTestUser();
    const incident = await setup(30, { assigneeId: assignee.id });
    await db.incidentRoleAssignment.create({
      data: { incidentId: incident.id, roleKey: 'COMMANDER', userId: commander.id },
    });

    await expect(processIncidentUpdateReminders(now)).resolves.toEqual({
      sent: 1,
      candidates: 1,
    });
    // Same window: nothing new, even when called directly.
    await expect(processIncidentUpdateReminders(now)).resolves.toEqual({
      sent: 0,
      candidates: 0,
    });
    await expect(
      sendIncidentUpdateReminderIfDue(incident.id, new Date(now.getTime() + 29 * MINUTE))
    ).resolves.toBe('not_due');

    expect(await reminders(commander.id)).toHaveLength(1);
    expect(await reminders(assignee.id)).toHaveLength(0);
    expect(await warRoomMessages(incident.id)).toHaveLength(1);
    expect(
      (await db.incident.findUniqueOrThrow({ where: { id: incident.id } })).updateReminderSentAt
    ).toEqual(now);

    // Next window, still no update: reminded again.
    await expect(
      sendIncidentUpdateReminderIfDue(incident.id, new Date(now.getTime() + 30 * MINUTE))
    ).resolves.toBe('sent');
    expect(await reminders(commander.id)).toHaveLength(2);
    expect(await warRoomMessages(incident.id)).toHaveLength(2);
  });

  it('falls back to the assignee without a commander', async () => {
    const assignee = await createTestUser();
    await setup(30, { assigneeId: assignee.id, priority: 'P2', status: 'ACKNOWLEDGED' });
    await processIncidentUpdateReminders(now);
    expect(await reminders(assignee.id)).toHaveLength(1);
  });

  it('still posts to the war room when nobody owns the incident', async () => {
    const incident = await setup();
    await expect(processIncidentUpdateReminders(now)).resolves.toMatchObject({ sent: 1 });
    expect(await warRoomMessages(incident.id)).toHaveLength(1);
  });

  it.each([
    ['P3 priority', { priority: 'P3' }],
    ['no priority', { priority: null }],
    ['SNOOZED', { status: 'SNOOZED' as const, snoozedUntil: new Date(now.getTime() + MINUTE) }],
    ['RESOLVED', { status: 'RESOLVED' as const }],
    ['a young incident', { createdAt: recent }],
  ])('skips %s', async (_label, overrides) => {
    const incident = await setup(30, overrides);
    await expect(processIncidentUpdateReminders(now)).resolves.toEqual({
      sent: 0,
      candidates: 0,
    });
    expect(await warRoomMessages(incident.id)).toHaveLength(0);
  });

  it('skips services with reminders off', async () => {
    await setup(null);
    await expect(processIncidentUpdateReminders(now)).resolves.toMatchObject({ sent: 0 });
  });

  it('treats a recent note as an update', async () => {
    const incident = await setup();
    await db.incidentNote.create({
      data: { incidentId: incident.id, content: 'Mitigation in progress', createdAt: recent },
    });
    await expect(processIncidentUpdateReminders(now)).resolves.toMatchObject({ sent: 0 });
  });

  it('treats a recent status page post for the incident as an update', async () => {
    const incident = await setup();
    const page = await createTestStatusPage();
    await db.statusPageAnnouncement.create({
      data: {
        statusPageId: page.id,
        incidentId: incident.id,
        title: 'Checkout degraded',
        message: 'We are investigating.',
        startDate: recent,
        createdAt: recent,
      },
    });
    await expect(processIncidentUpdateReminders(now)).resolves.toMatchObject({ sent: 0 });
  });

  it('a timeline entry alone is not an update', async () => {
    const incident = await setup();
    await db.incidentEvent.create({
      data: { incidentId: incident.id, type: 'ACKNOWLEDGED', message: 'Acked', createdAt: recent },
    });
    await expect(processIncidentUpdateReminders(now)).resolves.toMatchObject({ sent: 1 });
  });
});
