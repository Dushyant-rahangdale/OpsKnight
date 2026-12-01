import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  mayAct: vi.fn(),
  audit: vi.fn(),
  applyLifecycle: vi.fn(),
  notificationFindFirst: vi.fn(),
  notificationFindMany: vi.fn(),
  userFindMany: vi.fn(),
  feedbackCreate: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  default: {
    notification: { findFirst: mocks.notificationFindFirst, findMany: mocks.notificationFindMany },
    user: { findMany: mocks.userFindMany },
  },
}));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: (operation: (tx: unknown) => unknown) =>
    operation({ notificationProviderFeedback: { create: mocks.feedbackCreate } }),
}));
vi.mock('@/lib/access/user-incident-access', () => ({ userMayActOnIncident: mocks.mayAct }));
vi.mock('@/lib/audit', () => ({ emitAuditEvent: mocks.audit }));
vi.mock('@/lib/incidents/lifecycle', () => ({ applyIncidentLifecycleCommand: mocks.applyLifecycle }));

import {
  applyNotificationAction,
  findSmsReplyTarget,
  parseSmsReply,
  remoteActionState,
} from '@/lib/notifications/remote-actions';
import {
  createNotificationActionToken,
  smsReplyCode,
  verifyNotificationActionToken,
  NOTIFICATION_ACTION_TTL_MS,
} from '@/lib/notifications/action-token';
import { AppError } from '@/lib/errors';
import { notificationEndpointAddressHash } from '@/lib/user-notification-endpoints';

const page = (status = 'OPEN', userStatus = 'ACTIVE') => ({
  id: 'n-1',
  user: { id: 'u-1', name: 'Jane', status: userStatus },
  incident: { id: 'inc-1', title: 'DB down', status },
});
const input = {
  notificationId: 'n-1',
  userId: 'u-1',
  action: 'ACKNOWLEDGE' as const,
  via: 'SMS' as const,
  replayKey: 'SM1',
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXTAUTH_SECRET = 'x'.repeat(40);
  mocks.mayAct.mockResolvedValue(true);
  mocks.feedbackCreate.mockResolvedValue({});
  mocks.notificationFindFirst.mockResolvedValue(page());
  mocks.applyLifecycle.mockResolvedValue({
    changed: true,
    previousStatus: 'OPEN',
    status: 'ACKNOWLEDGED',
  });
});

describe('remoteActionState', () => {
  it('only acknowledges OPEN and only resolves OPEN or ACKNOWLEDGED', () => {
    expect(remoteActionState('ACKNOWLEDGE', 'OPEN')).toBe('RUN');
    expect(remoteActionState('ACKNOWLEDGE', 'ACKNOWLEDGED')).toBe('ALREADY');
    expect(remoteActionState('ACKNOWLEDGE', 'RESOLVED')).toBe('ALREADY');
    expect(remoteActionState('ACKNOWLEDGE', 'SNOOZED')).toBe('NOT_ACTIONABLE');
    expect(remoteActionState('RESOLVE', 'ACKNOWLEDGED')).toBe('RUN');
    expect(remoteActionState('RESOLVE', 'RESOLVED')).toBe('ALREADY');
    expect(remoteActionState('RESOLVE', 'SUPPRESSED')).toBe('NOT_ACTIONABLE');
  });
});

describe('applyNotificationAction', () => {
  it('acts as the recipient with expectedStatus, marks the page and audits once', async () => {
    const result = await applyNotificationAction(input);
    expect(result.outcome).toBe('DONE');
    expect(mocks.notificationFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'n-1', userId: 'u-1', incidentId: { not: null } } })
    );
    expect(mocks.feedbackCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ provider: 'notification-action-sms', providerEventId: 'SM1' }),
    });
    expect(mocks.applyLifecycle).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        incidentId: 'inc-1',
        command: 'ACKNOWLEDGE',
        source: 'SMS',
        expectedStatus: 'OPEN',
        actor: { id: 'u-1', name: 'Jane' },
        ackedNotification: { id: 'n-1', via: 'SMS', userId: 'u-1' },
      })
    );
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'incident.acknowledged' }),
      expect.anything()
    );
  });

  it('resolves through the EMAIL source without an acked notification', async () => {
    mocks.notificationFindFirst.mockResolvedValue(page('ACKNOWLEDGED'));
    mocks.applyLifecycle.mockResolvedValue({
      changed: true,
      previousStatus: 'ACKNOWLEDGED',
      status: 'RESOLVED',
    });
    await applyNotificationAction({ ...input, action: 'RESOLVE', via: 'LINK' });
    const call = mocks.applyLifecycle.mock.calls[0][1];
    expect(call).toMatchObject({ command: 'RESOLVE', source: 'EMAIL', expectedStatus: 'ACKNOWLEDGED' });
    expect(call.ackedNotification).toBeUndefined();
  });

  it('never acts for someone else, an inactive user or a page without an incident', async () => {
    mocks.notificationFindFirst.mockResolvedValue(null);
    expect((await applyNotificationAction(input)).outcome).toBe('NOT_ACTIONABLE');
    mocks.notificationFindFirst.mockResolvedValue(page('OPEN', 'DISABLED'));
    expect((await applyNotificationAction(input)).outcome).toBe('NOT_ACTIONABLE');
    expect(mocks.applyLifecycle).not.toHaveBeenCalled();
  });

  it('checks the per-incident policy for the recipient', async () => {
    mocks.mayAct.mockResolvedValue(false);
    expect((await applyNotificationAction(input)).outcome).toBe('FORBIDDEN');
    expect(mocks.mayAct).toHaveBeenCalledWith('u-1', 'inc-1', 'incident.acknowledge');
    expect(mocks.feedbackCreate).not.toHaveBeenCalled();
  });

  it('reports already-done states without writing', async () => {
    mocks.notificationFindFirst.mockResolvedValue(page('ACKNOWLEDGED'));
    expect((await applyNotificationAction(input)).outcome).toBe('ALREADY');
    expect(mocks.feedbackCreate).not.toHaveBeenCalled();
  });

  it('treats a replayed key as already handled', async () => {
    mocks.feedbackCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' })
    );
    expect((await applyNotificationAction(input)).outcome).toBe('ALREADY');
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it('maps a lost race to CONFLICT and other domain refusals to NEEDS_APP', async () => {
    mocks.applyLifecycle.mockRejectedValueOnce(
      new AppError({ code: 'INCIDENT_TRANSITION_CONFLICT', userMessage: 'changed' })
    );
    expect((await applyNotificationAction(input)).outcome).toBe('CONFLICT');
    mocks.applyLifecycle.mockRejectedValueOnce(
      new AppError({ code: 'VALIDATION_FAILED', userMessage: 'custom fields' })
    );
    expect((await applyNotificationAction(input)).outcome).toBe('NEEDS_APP');
  });

  it('does not audit an unchanged lifecycle result', async () => {
    mocks.applyLifecycle.mockResolvedValue({ changed: false, previousStatus: 'OPEN', status: 'OPEN' });
    expect((await applyNotificationAction(input)).outcome).toBe('ALREADY');
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe('SMS replies', () => {
  it('parses ack and resolve replies with an optional code', () => {
    expect(parseSmsReply('4')).toEqual({ action: 'ACKNOWLEDGE' });
    expect(parseSmsReply(' ack 0123 ')).toEqual({ action: 'ACKNOWLEDGE', code: '0123' });
    expect(parseSmsReply('6 9876')).toEqual({ action: 'RESOLVE', code: '9876' });
    expect(parseSmsReply('Resolve')).toEqual({ action: 'RESOLVE' });
    for (const bad of ['', 'hello', '5', '4 12', '4 12345', 'ack please'])
      expect(parseSmsReply(bad)).toBeNull();
  });

  it('gives a stable four-digit code per notification', () => {
    expect(smsReplyCode('n-1')).toMatch(/^\d{4}$/);
    expect(smsReplyCode('n-1')).toBe(smsReplyCode('n-1'));
  });

  const now = new Date('2026-11-30T12:00:00Z');
  const row = (id: string, incidentId: string, status = 'OPEN') => ({
    id,
    incidentId,
    incident: { status },
  });

  it('only looks at pages sent to that exact number in the last day', async () => {
    mocks.userFindMany.mockResolvedValue([{ id: 'u-1' }]);
    mocks.notificationFindMany.mockResolvedValue([row('n-1', 'inc-1')]);
    expect(await findSmsReplyTarget('+15550001', undefined, now)).toEqual({
      kind: 'TARGET',
      notificationId: 'n-1',
      userId: 'u-1',
    });
    expect(mocks.userFindMany.mock.calls[0][0]).toMatchObject({
      where: { phoneNumber: '+15550001', status: 'ACTIVE' },
      take: 2,
    });
    const query = mocks.notificationFindMany.mock.calls[0][0];
    expect(query.take).toBe(20);
    expect(query.where).toMatchObject({
      userId: 'u-1',
      channel: 'SMS',
      eventType: 'triggered',
      recipientHash: notificationEndpointAddressHash('SMS', '+15550001'),
      createdAt: { gte: new Date('2026-11-29T12:00:00Z') },
    });
  });

  it('does nothing for a number shared by two active users', async () => {
    mocks.userFindMany.mockResolvedValue([{ id: 'u-1' }, { id: 'u-2' }]);
    expect(await findSmsReplyTarget('+15550001', '1234', now)).toEqual({ kind: 'AMBIGUOUS' });
    expect(mocks.notificationFindMany).not.toHaveBeenCalled();
  });

  it('does nothing for an unknown number', async () => {
    mocks.userFindMany.mockResolvedValue([]);
    expect(await findSmsReplyTarget('+15550009', undefined, now)).toEqual({ kind: 'NONE' });
  });

  it('asks for the code when a bare reply could mean two open incidents', async () => {
    mocks.userFindMany.mockResolvedValue([{ id: 'u-1' }]);
    mocks.notificationFindMany.mockResolvedValue([row('n-2', 'inc-2'), row('n-1', 'inc-1')]);
    expect(await findSmsReplyTarget('+15550001', undefined, now)).toEqual({ kind: 'AMBIGUOUS' });
  });

  it('treats repeat pages for one incident, or settled ones, as unambiguous', async () => {
    mocks.userFindMany.mockResolvedValue([{ id: 'u-1' }]);
    mocks.notificationFindMany.mockResolvedValue([
      row('n-3', 'inc-1'),
      row('n-2', 'inc-2', 'RESOLVED'),
      row('n-1', 'inc-1'),
    ]);
    expect(await findSmsReplyTarget('+15550001', undefined, now)).toMatchObject({
      kind: 'TARGET',
      notificationId: 'n-3',
    });
  });

  it('accepts a code only for a page sent to this number', async () => {
    mocks.userFindMany.mockResolvedValue([{ id: 'u-1' }]);
    mocks.notificationFindMany.mockResolvedValue([row('n-2', 'inc-2'), row('n-1', 'inc-1')]);
    expect(await findSmsReplyTarget('+15550001', smsReplyCode('n-1'), now)).toEqual({
      kind: 'TARGET',
      notificationId: 'n-1',
      userId: 'u-1',
    });
    // A code from a page sent to another number (or older than a day) is not among the rows.
    const foreign = ['0000', '1111', '2222', '3333'].find(
      code => code !== smsReplyCode('n-1') && code !== smsReplyCode('n-2')
    );
    expect(await findSmsReplyTarget('+15550001', foreign, now)).toEqual({ kind: 'NONE' });
  });

  it('treats an expired page (outside the window) as no match', async () => {
    mocks.userFindMany.mockResolvedValue([{ id: 'u-1' }]);
    // The window filter is in the query; the database returns nothing older than a day.
    mocks.notificationFindMany.mockResolvedValue([]);
    expect(await findSmsReplyTarget('+15550001', smsReplyCode('n-old'), now)).toEqual({
      kind: 'NONE',
    });
  });
});

describe('notification action tokens', () => {
  it('round-trips, expires and rejects tampering', () => {
    const now = 1_000_000;
    const token = createNotificationActionToken(
      { notificationId: 'n-1', userId: 'u-1', action: 'RESOLVE' },
      now
    );
    expect(verifyNotificationActionToken(token, now)).toMatchObject({
      notificationId: 'n-1',
      userId: 'u-1',
      action: 'RESOLVE',
    });
    expect(verifyNotificationActionToken(token, now + NOTIFICATION_ACTION_TTL_MS)).toBeNull();
    const [payload, signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), userId: 'u-2' })
    ).toString('base64url');
    expect(verifyNotificationActionToken(`${forged}.${signature}`, now)).toBeNull();
    expect(verifyNotificationActionToken(`${token}.extra`, now)).toBeNull();
    expect(verifyNotificationActionToken('garbage', now)).toBeNull();
  });
});
