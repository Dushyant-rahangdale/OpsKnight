// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestUser, resetDatabase, testPrisma as db } from '../helpers/test-db';
import {
  createCentralNotificationIntent,
  deliverCentralNotification,
} from '@/lib/notification-control-plane';
import { ingestNotificationProviderFeedback } from '@/lib/notification-provider-feedback';
import { readNotificationRules, updateNotificationRules } from '@/lib/notifications/rules';
import { NOTIFICATION_PRIORITY } from '@/lib/notification-priority';

const describeIfRealDB =
  process.env.VITEST_USE_REAL_DB === '1' || process.env.CI ? describe : describe.skip;

async function openIncident(assigneeId: string | null = null) {
  const service = await db.service.create({ data: { name: `svc-${Math.random()}` } });
  return db.incident.create({
    data: {
      title: 'Checkout down',
      serviceId: service.id,
      status: 'OPEN',
      urgency: 'HIGH',
      assigneeId,
    },
  });
}

/** Stores a page exactly as escalation materialization does for one rule step. */
async function rulePage(input: {
  incidentId: string;
  createdAt: Date;
  userId: string;
  channel: 'SMS' | 'VOICE' | 'EMAIL';
  delayMinutes: number;
  scheduledAt?: Date;
  assigneeAtPage?: string | null;
}) {
  const eventKey = `ESCALATION:${input.incidentId}:p:0:0${
    input.delayMinutes ? `:rule:${input.channel}:${input.delayMinutes}` : ''
  }`;
  return createCentralNotificationIntent({
    category: 'INCIDENT',
    channel: input.channel,
    recipientType: 'USER',
    recipientId: input.userId,
    recipientAddress: input.channel === 'EMAIL' ? 'pager@example.test' : '+15550100',
    userId: input.userId,
    incidentId: input.incidentId,
    templateKey: 'incident-triggered',
    sourceType: 'INCIDENT',
    sourceId: input.incidentId,
    eventKey,
    displayMessage: 'Incident notification',
    trafficClass: 'CRITICAL',
    priority: NOTIFICATION_PRIORITY.RESPONDER_CRITICAL,
    escalationStepIndex: 0,
    eventAt: input.createdAt,
    scheduledAt: input.scheduledAt,
    payload: {
      kind: `INCIDENT_${input.channel}`,
      userId: input.userId,
      incidentId: input.incidentId,
      eventType: 'triggered',
      eventAt: input.createdAt.toISOString(),
      escalationGeneration: 0,
      escalationStep: 0,
      durableMessage: 'Checkout down',
      ...(input.delayMinutes
        ? { ruleDelayMinutes: input.delayMinutes, assigneeAtPage: input.assigneeAtPage ?? null }
        : {}),
    } as never,
  });
}

describeIfRealDB('personal notification rules against PostgreSQL', () => {
  beforeEach(async () => {
    process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
    await resetDatabase();
  });

  it('enforces delay and urgency bounds in the database itself', async () => {
    const user = await createTestUser();
    for (const data of [
      {
        userId: user.id,
        urgency: 'HIGH' as const,
        channel: 'SMS' as const,
        delayMinutes: 61,
        sortOrder: 0,
      },
      {
        userId: user.id,
        urgency: 'MEDIUM' as const,
        channel: 'SMS' as const,
        delayMinutes: 0,
        sortOrder: 0,
      },
    ]) {
      await expect(db.userNotificationRule.create({ data })).rejects.toThrow();
    }
  });

  it('replaces rules in one transaction, bumps the User revision and cascades on delete', async () => {
    const user = await createTestUser();
    const before = await readNotificationRules(user.id, db, ['PUSH', 'SMS']);
    expect(before.high).toEqual([]);
    const saved = await updateNotificationRules(
      user.id,
      {
        high: [
          { channel: 'PUSH', delayMinutes: 0 },
          { channel: 'SMS', delayMinutes: 2 },
        ],
        low: [],
      },
      { expectedRevision: before.revision, available: ['PUSH', 'SMS'] }
    );
    expect(saved.high).toEqual([
      { channel: 'PUSH', delayMinutes: 0 },
      { channel: 'SMS', delayMinutes: 2 },
    ]);
    expect(saved.revision).toBe(before.revision + 1);
    await expect(
      updateNotificationRules(
        user.id,
        { high: [], low: [] },
        { expectedRevision: before.revision, available: ['PUSH', 'SMS'] }
      )
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(await db.auditLog.count({ where: { action: 'user.notification_rules.updated' } })).toBe(
      1
    );
    await db.user.delete({ where: { id: user.id } });
    expect(await db.userNotificationRule.count()).toBe(0);
  });

  it('saving the alerts contact card does not move the revision the rules form holds', async () => {
    const user = await createTestUser();
    const before = await readNotificationRules(user.id, db, ['PUSH']);
    await db.userAlertsContact.create({ data: { userId: user.id, numbersHash: 'set-a' } });
    const saved = await updateNotificationRules(
      user.id,
      { high: [{ channel: 'PUSH', delayMinutes: 0 }], low: [] },
      { expectedRevision: before.revision, available: ['PUSH'] }
    );
    expect(saved.high).toHaveLength(1);
    await db.user.delete({ where: { id: user.id } });
    expect(await db.userAlertsContact.count()).toBe(0);
  });

  it('keeps a delayed step queued, dedupes a replay and drops it once the incident is acknowledged', async () => {
    const user = await createTestUser();
    const incident = await openIncident(user.id);
    const later = new Date(Date.now() + 5 * 60_000);
    const first = await rulePage({
      incidentId: incident.id,
      createdAt: incident.createdAt,
      userId: user.id,
      channel: 'VOICE',
      delayMinutes: 5,
      scheduledAt: later,
      assigneeAtPage: user.id,
    });
    const replay = await rulePage({
      incidentId: incident.id,
      createdAt: incident.createdAt,
      userId: user.id,
      channel: 'VOICE',
      delayMinutes: 5,
      scheduledAt: new Date(later.getTime() + 1_000),
      assigneeAtPage: user.id,
    });
    expect(replay).toMatchObject({ id: first.id, created: false });
    expect(await deliverCentralNotification(first.id)).toMatchObject({ claimed: false });

    await db.incident.update({
      where: { id: incident.id },
      data: { status: 'ACKNOWLEDGED', acknowledgedAt: new Date() },
    });
    await db.notification.update({
      where: { id: first.id },
      data: {
        scheduledAt: new Date(Date.now() - 1_000),
        nextAttemptAt: new Date(Date.now() - 1_000),
      },
    });
    await deliverCentralNotification(first.id);
    expect(await db.notification.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({
      status: 'SKIPPED',
      errorMsg: 'Incident is now ACKNOWLEDGED',
    });
  });

  it('drops a delayed step when the incident is reassigned away from the paged owner', async () => {
    const owner = await createTestUser();
    const other = await createTestUser();
    const incident = await openIncident(owner.id);
    const page = await rulePage({
      incidentId: incident.id,
      createdAt: incident.createdAt,
      userId: owner.id,
      channel: 'SMS',
      delayMinutes: 2,
      scheduledAt: new Date(Date.now() - 1_000),
      assigneeAtPage: owner.id,
    });
    await db.incident.update({ where: { id: incident.id }, data: { assigneeId: other.id } });
    await deliverCentralNotification(page.id);
    expect(await db.notification.findUniqueOrThrow({ where: { id: page.id } })).toMatchObject({
      status: 'SKIPPED',
      errorMsg: 'Incident was reassigned away from this responder',
    });
  });

  it('pulls the next step forward once when a provider hard-bounces a page', async () => {
    const user = await createTestUser();
    const incident = await openIncident(user.id);
    const email = await rulePage({
      incidentId: incident.id,
      createdAt: incident.createdAt,
      userId: user.id,
      channel: 'EMAIL',
      delayMinutes: 0,
    });
    const sms = await rulePage({
      incidentId: incident.id,
      createdAt: incident.createdAt,
      userId: user.id,
      channel: 'SMS',
      delayMinutes: 3,
      scheduledAt: new Date(Date.now() + 3 * 60_000),
      assigneeAtPage: user.id,
    });
    const voice = await rulePage({
      incidentId: incident.id,
      createdAt: incident.createdAt,
      userId: user.id,
      channel: 'VOICE',
      delayMinutes: 6,
      scheduledAt: new Date(Date.now() + 6 * 60_000),
      assigneeAtPage: user.id,
    });
    await db.notification.update({
      where: { id: email.id },
      data: { status: 'SENT', providerMessageId: 'msg-bounce', deliveryProvider: 'fixture' },
    });
    const before = Date.now();
    await ingestNotificationProviderFeedback({
      provider: 'fixture',
      providerEventId: 'evt-bounce',
      providerMessageId: 'msg-bounce',
      type: 'HARD_BOUNCE',
      occurredAt: new Date(),
    });
    const [smsRow, voiceRow] = await Promise.all([
      db.notification.findUniqueOrThrow({ where: { id: sms.id } }),
      db.notification.findUniqueOrThrow({ where: { id: voice.id } }),
    ]);
    expect(smsRow.scheduledAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(smsRow.scheduledAt.getTime()).toBeGreaterThanOrEqual(before - 1_000);
    expect(voiceRow.scheduledAt.getTime()).toBeGreaterThan(Date.now() + 5 * 60_000);
  });
});
