/**
 * The "nobody acknowledged" alert against Postgres: it waits out the last level's acknowledgement
 * window, is fenced by the incident's lifecycle and escalation generation, is written once however
 * often (or concurrently) the terminal check runs, and never falls back to the org admins.
 */
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import {
  testPrisma as db,
  resetDatabase,
  createTestUser,
  createTestService,
  createTestIncident,
  createTestEscalationPolicy,
  createTestNotificationProvider,
  createTestTeam,
} from '../helpers/test-db';
import { executeEscalation } from '@/lib/escalation';
import { executeIncidentLifecycleCommand } from '@/lib/incidents/lifecycle';
import { loadIncidentResponders } from '@/lib/incidents/responders';
import { syncUserNotificationEndpoint } from '@/lib/user-notification-endpoints';

// Each test runs several escalation passes and lifecycle transitions against Postgres; a loaded
// runner needs more than the defaults (a timed-out test also leaves the next reset racing it).
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

beforeEach(async () => {
  await resetDatabase();
  // Email is only a channel when a provider is configured; nothing listens on this port.
  await createTestNotificationProvider('smtp', {
    host: '127.0.0.1',
    port: 2525,
    user: 'irc-local',
    password: 'irc-local-only',
    fromEmail: 'irc@example.com',
  });
});
afterAll(() => db.$disconnect());

async function responder(name: string) {
  const user = await createTestUser({ name, emailNotificationsEnabled: true });
  await syncUserNotificationEndpoint({ userId: user.id, channel: 'EMAIL', address: user.email });
  return user;
}

/** A one-level policy (delay 0) on a service whose team has a lead. */
async function setup(options: { team?: boolean; urgency?: 'LOW' | 'HIGH' } = {}) {
  const alice = await responder('Alice');
  const admin = await createTestUser({ name: 'Org Admin', role: 'ADMIN' });
  const lead = await responder('Team Lead');
  const team =
    options.team === false ? null : await createTestTeam('Payments', { teamLeadId: lead.id });
  const policy = await createTestEscalationPolicy(`One level ${Date.now()}`, [
    { stepOrder: 0, delayMinutes: 0, targetType: 'USER', targetUserId: alice.id },
  ]);
  const service = await createTestService('Checkout', team?.id ?? null, {
    escalationPolicyId: policy.id,
  });
  const incident = await createTestIncident('Checkout down', service.id, {
    urgency: options.urgency ?? 'HIGH',
    escalationStatus: 'ESCALATING',
    currentEscalationStep: 0,
    escalationGeneration: 1,
    nextEscalationAt: new Date(),
  });
  return { alice, admin, lead, policy, incident };
}

const state = (id: string) => db.incident.findUniqueOrThrow({ where: { id } });
const alerts = (id: string) =>
  db.inAppNotification.findMany({
    where: { entityId: id, title: 'Escalation Exhausted' },
    select: { userId: true },
  });
const exhaustedEvents = async (id: string) =>
  (await db.incidentEvent.findMany({ where: { incidentId: id }, select: { message: true } }))
    .map(event => event.message)
    .filter(message => message.includes('nobody acknowledging'));
async function endWindow(id: string) {
  await db.incident.update({
    where: { id },
    data: { nextEscalationAt: new Date(Date.now() - 1000) },
  });
}

it('pages the last level without alerting, then alerts the team lead once after the window', async () => {
  const { incident, lead, admin } = await setup();

  expect(await executeEscalation(incident.id, 0, { generation: 1 })).toMatchObject({
    outcome: 'STEP_EXECUTED',
  });
  const waiting = await state(incident.id);
  expect(waiting).toMatchObject({ escalationStatus: 'ESCALATING', currentEscalationStep: 1 });
  // A zero-delay last level still gets the 5-minute minimum window.
  expect(waiting.nextEscalationAt!.getTime() - Date.now()).toBeGreaterThan(4.5 * 60_000);
  expect(await alerts(incident.id)).toEqual([]);
  expect(await exhaustedEvents(incident.id)).toEqual([]);

  // A check that runs early (a stray job, the scanner) waits.
  expect(await executeEscalation(incident.id, 1, { generation: 1 })).toMatchObject({
    outcome: 'STEP_SCHEDULED',
  });
  expect(await alerts(incident.id)).toEqual([]);

  await endWindow(incident.id);
  // Two replicas run the same check at once, then a replay: one alert in total.
  await Promise.all([
    executeEscalation(incident.id, 1, { generation: 1 }),
    executeEscalation(incident.id, 1, { generation: 1 }),
  ]);
  await executeEscalation(incident.id, 1, { generation: 1 });

  expect(await state(incident.id)).toMatchObject({
    escalationStatus: 'COMPLETED',
    currentEscalationStep: null,
    nextEscalationAt: null,
  });
  expect(await alerts(incident.id)).toEqual([{ userId: lead.id }]);
  expect(await alerts(incident.id)).not.toContainEqual({ userId: admin.id });
  expect(await exhaustedEvents(incident.id)).toEqual([
    'Escalation policy exhausted with nobody acknowledging. Alerted Team Lead.',
  ]);
  const intents = await db.notification.findMany({
    where: { incidentId: incident.id, userId: lead.id },
    select: { channel: true },
  });
  expect(intents).toEqual([{ channel: 'EMAIL' }]);

  // The alert is a notice to the lead, not a page: the responders card does not list it.
  const responders = await loadIncidentResponders({
    incidentId: incident.id,
    viewerId: lead.id,
    scheduleWhere: null,
  });
  expect(responders?.people.map(person => person.userId)).not.toContain(lead.id);
});

it('an acknowledgement during the window cancels the alert', async () => {
  const { incident } = await setup();
  await executeEscalation(incident.id, 0, { generation: 1 });

  await executeIncidentLifecycleCommand({
    incidentId: incident.id,
    command: 'ACKNOWLEDGE',
    source: 'WEB',
  });
  await endWindow(incident.id);
  await executeEscalation(incident.id, 1, { generation: 1 });

  expect(await alerts(incident.id)).toEqual([]);
  expect(await exhaustedEvents(incident.id)).toEqual([]);
  expect(await state(incident.id)).toMatchObject({ status: 'ACKNOWLEDGED' });
});

it('a reopen starts a new run that waits for its own window again', async () => {
  const { incident, lead } = await setup();
  await executeEscalation(incident.id, 0, { generation: 1 });
  await executeIncidentLifecycleCommand({
    incidentId: incident.id,
    command: 'RESOLVE',
    source: 'WEB',
  });
  await executeIncidentLifecycleCommand({
    incidentId: incident.id,
    command: 'REOPEN',
    source: 'WEB',
  });

  const reopened = await state(incident.id);
  expect(reopened).toMatchObject({ escalationGeneration: 2, currentEscalationStep: 0 });
  // The old run's check is stale.
  expect(await executeEscalation(incident.id, 1, { generation: 1 })).toMatchObject({
    outcome: 'SUPERSEDED',
  });
  // Level 1 pages again; still no alert.
  expect(await executeEscalation(incident.id, 0, { generation: 2 })).toMatchObject({
    outcome: 'STEP_EXECUTED',
  });
  expect(await state(incident.id)).toMatchObject({
    escalationStatus: 'ESCALATING',
    currentEscalationStep: 1,
    escalationGeneration: 2,
  });
  expect(await alerts(incident.id)).toEqual([]);

  await endWindow(incident.id);
  await executeEscalation(incident.id, 1, { generation: 2 });
  expect(await alerts(incident.id)).toEqual([{ userId: lead.id }]);
});

it.each([
  ['ACKNOWLEDGE', 'UNACKNOWLEDGE'],
  ['SNOOZE', 'UNSNOOZE'],
  ['SUPPRESS', 'UNSUPPRESS'],
] as const)(
  'a %s during the window cancels the alert; %s restarts the policy at level 1',
  async (pause, resume) => {
    const { incident } = await setup();
    await executeEscalation(incident.id, 0, { generation: 1 });
    await executeIncidentLifecycleCommand({
      incidentId: incident.id,
      command: pause,
      source: 'WEB',
      ...(pause === 'SNOOZE' ? { snoozedUntil: new Date(Date.now() + 3_600_000) } : {}),
    });
    await endWindow(incident.id);
    await executeEscalation(incident.id, 1, { generation: 1 });
    expect(await alerts(incident.id)).toEqual([]);

    await executeIncidentLifecycleCommand({
      incidentId: incident.id,
      command: resume,
      source: 'WEB',
    });
    const resumed = await state(incident.id);
    expect(resumed).toMatchObject({ status: 'OPEN', escalationStatus: 'ESCALATING' });
    // Not parked past the last level: the resumed run pages level 1 again (a finished run did).
    expect(resumed.currentEscalationStep ?? 0).toBe(0);
    expect(
      await executeEscalation(incident.id, 0, { generation: resumed.escalationGeneration })
    ).toMatchObject({ outcome: 'STEP_EXECUTED' });
    expect(await alerts(incident.id)).toEqual([]);
  }
);

it('does not alert for a low-urgency incident its step conditions leave for triage', async () => {
  const { incident, policy } = await setup({ urgency: 'LOW' });
  const step = await db.escalationRule.findFirstOrThrow({ where: { policyId: policy.id } });
  await db.escalationRuleCondition.create({
    data: { ruleId: step.id, field: 'URGENCY', operator: 'IN', values: ['HIGH'] },
  });

  await executeEscalation(incident.id, 0, { generation: 1 });

  expect(await state(incident.id)).toMatchObject({ escalationStatus: 'FAILED' });
  expect(await alerts(incident.id)).toEqual([]);
  expect(await exhaustedEvents(incident.id)).toEqual([]);
});

it('alerts at once when the run could reach nobody (FAILED)', async () => {
  const { incident, alice, lead } = await setup();
  await db.user.update({ where: { id: alice.id }, data: { status: 'DISABLED' } });

  await executeEscalation(incident.id, 0, { generation: 1 });

  expect(await state(incident.id)).toMatchObject({ escalationStatus: 'FAILED' });
  expect(await alerts(incident.id)).toEqual([{ userId: lead.id }]);
  expect(await exhaustedEvents(incident.id)).toEqual([
    'Escalation failed with nobody acknowledging. Alerted Team Lead.',
  ]);
});

it('with no team, emails nobody (never the org admins) and tells the assignee in-app', async () => {
  const { incident, alice, admin } = await setup({ team: false });
  await executeEscalation(incident.id, 0, { generation: 1 });
  // Level 1 took ownership: Alice is the assignee.
  expect(await state(incident.id)).toMatchObject({ assigneeId: alice.id });

  await endWindow(incident.id);
  await executeEscalation(incident.id, 1, { generation: 1 });

  expect(await alerts(incident.id)).toEqual([{ userId: alice.id }]);
  expect(await alerts(incident.id)).not.toContainEqual({ userId: admin.id });
  expect(
    await db.notification.count({ where: { incidentId: incident.id, userId: admin.id } })
  ).toBe(0);
  // The only durable notifications are Alice's own page.
  expect(
    await db.notification.count({ where: { incidentId: incident.id, NOT: { userId: alice.id } } })
  ).toBe(0);
  expect(await exhaustedEvents(incident.id)).toEqual([
    'Escalation ran out with nobody acknowledging. No team lead or owner to alert — assign this service to a team.',
  ]);
});
