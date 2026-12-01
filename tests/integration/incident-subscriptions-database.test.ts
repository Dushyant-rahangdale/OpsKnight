// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestUser, resetDatabase, testPrisma as db } from '../helpers/test-db';
import {
  notifyIncidentSubscribers,
  readIncidentSubscriptions,
  updateIncidentSubscriptions,
} from '@/lib/notifications/subscriptions';
import { applyNotificationAction, findSmsReplyTarget } from '@/lib/notifications/remote-actions';
import { smsReplyCode } from '@/lib/notifications/action-token';
import { notificationEndpointAddressHash } from '@/lib/user-notification-endpoints';

process.env.NOTIFICATION_ACTION_SIGNING_SECRET ??= 'integration-reply-code-secret'.padEnd(40, 'x');

const describeIfRealDB =
  process.env.VITEST_USE_REAL_DB === '1' || process.env.CI ? describe : describe.skip;

async function incidentOn(serviceId: string, urgency: 'HIGH' | 'LOW' = 'HIGH') {
  return db.incident.create({
    data: { title: 'Checkout down', serviceId, status: 'OPEN', urgency },
  });
}

describeIfRealDB('incident subscriptions (database)', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('stores enum arrays, enforces the scope check and replaces rows atomically', async () => {
    const user = await createTestUser({ role: 'ADMIN' });
    const service = await db.service.create({ data: { name: 'Payments' } });
    const before = await readIncidentSubscriptions(user.id);
    const view = await updateIncidentSubscriptions(
      user.id,
      {
        involved: { events: ['RESOLVED'], channels: ['EMAIL'] },
        services: [
          { serviceId: service.id, urgencies: ['HIGH'], events: ['TRIGGERED'], channels: ['PUSH'] },
        ],
      },
      { expectedRevision: before.revision }
    );
    expect(view.revision).toBeGreaterThan(before.revision);
    expect(view.services).toEqual([
      {
        serviceId: service.id,
        serviceName: 'Payments',
        urgencies: ['HIGH'],
        events: ['TRIGGERED'],
        channels: ['PUSH'],
      },
    ]);
    expect(view.involved).toEqual({ events: ['RESOLVED'], channels: ['EMAIL'] });
    await expect(
      db.userIncidentSubscription.create({
        data: { userId: user.id, scope: 'SERVICE', events: ['TRIGGERED'] },
      })
    ).rejects.toThrow();
    await expect(
      updateIncidentSubscriptions(
        user.id,
        { involved: null, services: [] },
        { expectedRevision: 1 }
      )
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(
      await db.auditLog.count({ where: { action: 'user.incident_subscriptions.updated' } })
    ).toBe(1);
  });

  it('notifies matching subscribers in app, skipping people already paged', async () => {
    const service = await db.service.create({ data: { name: 'Payments' } });
    const follower = await createTestUser({ role: 'ADMIN' });
    const paged = await createTestUser({ role: 'ADMIN' });
    const lowOnly = await createTestUser({ role: 'ADMIN' });
    await db.userIncidentSubscription.createMany({
      data: [follower, paged].map(user => ({
        userId: user.id,
        scope: 'SERVICE',
        serviceId: service.id,
        events: ['TRIGGERED'],
      })),
    });
    await db.userIncidentSubscription.create({
      data: {
        userId: lowOnly.id,
        scope: 'SERVICE',
        serviceId: service.id,
        events: ['TRIGGERED'],
        urgencies: ['LOW'],
      },
    });
    const incident = await incidentOn(service.id);
    await db.notification.create({
      data: { incidentId: incident.id, userId: paged.id, channel: 'EMAIL', eventType: 'triggered' },
    });

    expect(await notifyIncidentSubscribers({ incidentId: incident.id, event: 'TRIGGERED' })).toBe(
      1
    );
    // Retry of the same event creates nothing new.
    await notifyIncidentSubscribers({ incidentId: incident.id, event: 'TRIGGERED' });
    const inApp = await db.inAppNotification.findMany({
      where: { entityId: incident.id },
      select: { userId: true },
    });
    expect(inApp.map(row => row.userId)).toEqual([follower.id]);
  });

  it('acknowledges from an SMS reply once, audited once, and finds the page by code', async () => {
    const service = await db.service.create({ data: { name: 'Payments' } });
    const responder = await createTestUser({ role: 'RESPONDER' });
    await db.user.update({ where: { id: responder.id }, data: { phoneNumber: '+15550100' } });
    const incident = await incidentOn(service.id);
    const page = await db.notification.create({
      data: {
        incidentId: incident.id,
        userId: responder.id,
        channel: 'SMS',
        eventType: 'triggered',
        recipientHash: notificationEndpointAddressHash('SMS', '+15550100'),
      },
    });
    const found = await findSmsReplyTarget('+15550100', smsReplyCode(page.id));
    expect(found).toEqual({ kind: 'TARGET', notificationId: page.id, userId: responder.id });
    const target = { notificationId: page.id, userId: responder.id };
    // The same code from another number never resolves to this page.
    const other = await createTestUser({ role: 'RESPONDER' });
    await db.user.update({ where: { id: other.id }, data: { phoneNumber: '+15550199' } });
    expect(await findSmsReplyTarget('+15550199', smsReplyCode(page.id))).toEqual({ kind: 'NONE' });

    const first = await applyNotificationAction({
      ...target!,
      action: 'ACKNOWLEDGE',
      via: 'SMS',
      replayKey: 'SM-1',
    });
    expect(first.outcome).toBe('DONE');
    const replay = await applyNotificationAction({
      ...target!,
      action: 'ACKNOWLEDGE',
      via: 'SMS',
      replayKey: 'SM-1',
    });
    expect(replay.outcome).toBe('ALREADY');
    // Someone else putting the same number on their profile does not block replies: the match is
    // the page actually sent to that number.
    const twin = await createTestUser({ role: 'RESPONDER' });
    await db.user.update({ where: { id: twin.id }, data: { phoneNumber: '+15550100' } });
    expect(await findSmsReplyTarget('+15550100', smsReplyCode(page.id))).toEqual({
      kind: 'TARGET',
      notificationId: page.id,
      userId: responder.id,
    });
    expect((await db.incident.findUniqueOrThrow({ where: { id: incident.id } })).status).toBe(
      'ACKNOWLEDGED'
    );
    expect((await db.notification.findUniqueOrThrow({ where: { id: page.id } })).ackedVia).toBe(
      'SMS'
    );
    expect(
      await db.auditLog.count({ where: { action: 'incident.acknowledged', entityId: incident.id } })
    ).toBe(1);
  });
});
