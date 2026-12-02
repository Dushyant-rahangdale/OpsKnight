import { afterAll, beforeEach, expect, it } from 'vitest';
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
import { switchIncidentEscalationPolicy } from '@/lib/escalation/policy-switch';
import { pageIncidentResponders } from '@/lib/escalation/responder-page';
import { syncUserNotificationEndpoint } from '@/lib/user-notification-endpoints';

beforeEach(async () => {
  await resetDatabase();
});
afterAll(() => db.$disconnect());

async function responder(name: string, role?: 'RESPONDER') {
  const user = await createTestUser({
    name,
    emailNotificationsEnabled: true,
    ...(role ? { role } : {}),
  });
  await syncUserNotificationEndpoint({ userId: user.id, channel: 'EMAIL', address: user.email });
  return user;
}

/** Email is only a channel when a provider is configured; nothing listens on this port. */
function localSmtp() {
  return createTestNotificationProvider('smtp', {
    host: '127.0.0.1',
    port: 2525,
    user: 'irc-local',
    password: 'irc-local-only',
    fromEmail: 'irc@example.com',
  });
}

it('switches policy by upserting the pin and restarting at level 1 under a new generation', async () => {
  const alice = await responder('Alice');
  const bob = await responder('Bob');
  const actor = await createTestUser({ name: 'Operator' });
  const original = await createTestEscalationPolicy(`Original ${Date.now()}`, [
    { stepOrder: 0, delayMinutes: 0, targetType: 'USER', targetUserId: alice.id },
    { stepOrder: 1, delayMinutes: 10, targetType: 'USER', targetUserId: alice.id },
  ]);
  const replacement = await createTestEscalationPolicy(
    `Replacement ${Date.now()}`,
    [{ stepOrder: 0, delayMinutes: 5, targetType: 'USER', targetUserId: bob.id }],
    { repeatCount: 2 }
  );
  const service = await createTestService('Switch', null, { escalationPolicyId: original.id });
  const incident = await createTestIncident('Switch me', service.id, {
    escalationStatus: 'ESCALATING',
    currentEscalationStep: 1,
    escalationGeneration: 3,
    escalationRepeat: 1,
    nextEscalationAt: new Date(Date.now() + 600_000),
  });

  const now = new Date();
  const result = await switchIncidentEscalationPolicy({
    incidentId: incident.id,
    policyId: replacement.id,
    actor: { userId: actor.id, name: 'Operator' },
    now,
  });

  expect(result.noop).toBe(false);
  const pin = await db.incidentAutomationDecision.findUniqueOrThrow({
    where: { incidentId: incident.id },
  });
  expect(pin).toMatchObject({
    mode: 'LIVE',
    routeType: 'ESCALATION_POLICY',
    escalationPolicyId: replacement.id,
  });
  expect(
    (pin.summary as { responderPolicy: { repeatCount: number } }).responderPolicy
  ).toMatchObject({ id: replacement.id, repeatCount: 2 });
  const after = await db.incident.findUniqueOrThrow({ where: { id: incident.id } });
  expect(after).toMatchObject({
    escalationStatus: 'ESCALATING',
    currentEscalationStep: 0,
    escalationGeneration: 4,
    escalationRepeat: 0,
    nextEscalationAt: new Date(now.getTime() + 5 * 60_000),
  });
  const jobs = await db.backgroundJob.findMany({
    where: { type: 'ESCALATION', status: 'PENDING' },
    select: { payload: true },
  });
  expect(jobs.map(job => job.payload)).toEqual([
    expect.objectContaining({ incidentId: incident.id, generation: 4, stepIndex: 0 }),
  ]);

  // Switching again to the same policy changes nothing.
  const again = await switchIncidentEscalationPolicy({
    incidentId: incident.id,
    policyId: replacement.id,
    actor: { userId: actor.id },
  });
  expect(again.noop).toBe(true);
  expect(await db.incidentAutomationDecision.count({ where: { incidentId: incident.id } })).toBe(1);
});

it('pages a responder without changing the owner, materializing durable intents once', async () => {
  await localSmtp();
  const owner = await responder('Owner');
  // A responder can read the incident, so the page also makes her a follower.
  const carol = await responder('Carol', 'RESPONDER');
  const actor = await createTestUser({ name: 'Requester' });
  const service = await createTestService('Page');
  const incident = await createTestIncident('Page someone', service.id, {
    assigneeId: owner.id,
    status: 'ACKNOWLEDGED',
  });

  const input = {
    incidentId: incident.id,
    actor: { userId: actor.id, name: 'Requester' },
    target: { type: 'USER' as const, userId: carol.id },
    resolved: { userIds: [carol.id], targetName: 'Carol' },
    eventKey: `RESPONDER_PAGE:${incident.id}:request-1`,
  };
  const first = await pageIncidentResponders(input);
  expect(first).toMatchObject({ outcome: 'STEP_EXECUTED', escalated: true, targetCount: 1 });
  // A retry with the same request key lands on the same rows.
  await pageIncidentResponders(input);

  const intents = await db.notification.findMany({
    where: { incidentId: incident.id, userId: carol.id },
    select: { channel: true, status: true },
  });
  expect(intents).toHaveLength(1);
  expect(intents[0].channel).toBe('EMAIL');
  expect(
    await db.inAppNotification.count({ where: { entityId: incident.id, userId: carol.id } })
  ).toBe(1);
  expect(
    await db.incidentWatcher.findMany({
      where: { incidentId: incident.id },
      select: { userId: true, role: true },
    })
  ).toEqual([{ userId: carol.id, role: 'FOLLOWER' }]);
  const after = await db.incident.findUniqueOrThrow({ where: { id: incident.id } });
  expect(after).toMatchObject({ assigneeId: owner.id, status: 'ACKNOWLEDGED' });
});

it('repeats a policy after its last level, waits out the window, then alerts the team lead once', async () => {
  await localSmtp();
  const alice = await responder('Alice');
  await createTestUser({ name: 'Org Admin', role: 'ADMIN' });
  const lead = await createTestUser({ name: 'Team Lead' });
  const team = await createTestTeam('Payments', { teamLeadId: lead.id });
  const policy = await createTestEscalationPolicy(
    `Repeat ${Date.now()}`,
    [{ stepOrder: 0, delayMinutes: 0, targetType: 'USER', targetUserId: alice.id }],
    { repeatCount: 1 }
  );
  const service = await createTestService('Repeat', team.id, { escalationPolicyId: policy.id });
  const incident = await createTestIncident('Nobody acks', service.id, {
    escalationStatus: 'ESCALATING',
    currentEscalationStep: 0,
    escalationGeneration: 1,
    nextEscalationAt: new Date(),
  });

  const first = await executeEscalation(incident.id);
  expect(first).toMatchObject({ outcome: 'STEP_EXECUTED', nextStepScheduled: true });
  expect(await db.incident.findUniqueOrThrow({ where: { id: incident.id } })).toMatchObject({
    escalationStatus: 'ESCALATING',
    currentEscalationStep: 0,
    escalationGeneration: 2,
    escalationRepeat: 1,
  });
  const second = await executeEscalation(incident.id);
  // The last level of the last repeat paged: the run now waits for an acknowledgement.
  expect(second).toMatchObject({ outcome: 'STEP_EXECUTED', nextStepScheduled: false });
  const waiting = await db.incident.findUniqueOrThrow({ where: { id: incident.id } });
  expect(waiting).toMatchObject({
    escalationStatus: 'ESCALATING',
    currentEscalationStep: 1,
    escalationGeneration: 2,
    escalationRepeat: 1,
  });
  expect(waiting.nextEscalationAt!.getTime() - Date.now()).toBeGreaterThan(4 * 60_000);
  const alertsFor = () =>
    db.inAppNotification.findMany({
      where: { entityId: incident.id, title: 'Escalation Exhausted' },
      select: { userId: true },
    });
  expect(await alertsFor()).toEqual([]);

  // The window ends with nobody acknowledging.
  await db.incident.update({
    where: { id: incident.id },
    data: { nextEscalationAt: new Date(Date.now() - 1000) },
  });
  expect(await executeEscalation(incident.id, 1, { generation: 2 })).toMatchObject({
    outcome: 'COMPLETED',
  });
  // A replay of the same check sends nothing more.
  await executeEscalation(incident.id, 1, { generation: 2 });
  expect(await db.incident.findUniqueOrThrow({ where: { id: incident.id } })).toMatchObject({
    escalationStatus: 'COMPLETED',
    currentEscalationStep: null,
  });

  const attempts = await db.escalationStepAttempt.findMany({
    where: { incidentId: incident.id },
    select: { generation: true, stepIndex: true },
    orderBy: { generation: 'asc' },
  });
  expect(attempts).toEqual([
    { generation: 1, stepIndex: 0 },
    { generation: 2, stepIndex: 0 },
  ]);
  // The team lead, never the org admins.
  expect(await alertsFor()).toEqual([{ userId: lead.id }]);
  const events = await db.incidentEvent.findMany({
    where: { incidentId: incident.id },
    select: { message: true },
  });
  const messages = events.map(event => event.message);
  expect(messages).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/^Repeating escalation policy \(1 of 1\)/),
      expect.stringMatching(/^Final escalation level reached\. Waiting for acknowledgement until/),
      'Escalation policy exhausted with nobody acknowledging. Alerted Team Lead.',
    ])
  );
  expect(messages.filter(message => message.includes('nobody acknowledging'))).toHaveLength(1);
});
