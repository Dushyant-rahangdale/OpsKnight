import { beforeEach, describe, expect, it, vi } from 'vitest';

const publishMock = vi.fn();
const enqueueNotificationMock = vi.fn();
const enqueueJiraMock = vi.fn();
const incidentFindUniqueMock = vi.fn();
const externalLinksFindManyMock = vi.fn();
const rateLimitMock = vi.fn();

vi.mock('@/lib/chatops/squire/publish', () => ({
  publishSquireUpdate: (...args: unknown[]) => publishMock(...args),
}));
vi.mock('@/lib/notification-control-plane', () => ({
  enqueueCentralNotification: (...args: unknown[]) => enqueueNotificationMock(...args),
}));
vi.mock('@/lib/external-operations', () => ({
  enqueueJiraCommentOperations: (...args: unknown[]) => enqueueJiraMock(...args),
  jiraCommentableIncidentLinksWhere: (incidentId: string) => ({ incidentId }),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    incident: { findUnique: (...args: unknown[]) => incidentFindUniqueMock(...args) },
    externalIssueLink: { findMany: (...args: unknown[]) => externalLinksFindManyMock(...args) },
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (...args: unknown[]) => rateLimitMock(...args),
}));
vi.mock('@/lib/env-validation', () => ({
  getBaseUrl: () => 'https://app.example.com',
}));
vi.mock('@/lib/encryption', () => ({
  getEncryptionKey: () => '0123456789abcdef0123456789abcdef',
}));

import {
  deliverAutoInvestigation,
  initialDeliveryReceipt,
} from '@/lib/intelligence/auto-investigation/deliver';
import { deliverySchema } from '@/lib/intelligence/auto-investigation/contract';

describe('auto-investigation delivery receipts and retries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    incidentFindUniqueMock.mockResolvedValue({ status: 'OPEN' });
    rateLimitMock.mockResolvedValue({ allowed: true });
    externalLinksFindManyMock.mockResolvedValue([]);
  });

  it('records queued, delivered, suppressed, and failed states with idempotent keys and retries only failed targets', async () => {
    const plan = deliverySchema.parse({
      targets: ['WAR_ROOM', 'JIRA', 'WEBHOOK'],
      webhookUrl: 'https://hooks.example.com/squire',
    });

    const initial = initialDeliveryReceipt('inc-1', 1, plan, new Date('2026-12-04T00:00:00Z'));
    expect(initial?.destinations.every(d => d.status === 'queued')).toBe(true);
    expect(initial?.pendingDispatch).toBe(true);

    publishMock.mockResolvedValue('delivered');
    enqueueNotificationMock.mockRejectedValueOnce(new Error('webhook down'));

    const first = await deliverAutoInvestigation({
      incidentId: 'inc-1',
      title: 'Checkout 500s',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      attempt: 1,
      now: new Date('2026-12-04T00:01:00Z'),
    });

    expect(first.outcome).toBe('partial');
    expect(first.hasFailed).toBe(true);
    expect(first.nextRetryAt).not.toBeNull();
    expect(first.destinations).toEqual([
      expect.objectContaining({
        target: 'WAR_ROOM',
        status: 'delivered',
        idempotencyKey: 'squire-auto-investigation:inc-1:1:war_room',
      }),
      expect.objectContaining({
        target: 'JIRA',
        status: 'suppressed',
        reason: 'no_linked_issue',
        idempotencyKey: 'squire-auto-investigation:inc-1:1:jira',
      }),
      expect.objectContaining({
        target: 'WEBHOOK',
        status: 'failed',
        error: 'Error',
        idempotencyKey: 'squire-auto-investigation:inc-1:1:webhook',
      }),
    ]);

    // Retry ONLY the failed target (WEBHOOK); WAR_ROOM and JIRA are preserved untouched.
    publishMock.mockClear();
    enqueueNotificationMock.mockClear();
    enqueueNotificationMock.mockResolvedValueOnce({ id: 'notif-1' });
    const failedSet = new Set(
      first.destinations.filter(d => d.status === 'failed').map(d => d.target)
    );
    const second = await deliverAutoInvestigation({
      incidentId: 'inc-1',
      title: 'Checkout 500s',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      onlyTargets: failedSet,
      priorDestinations: first.destinations,
      attempt: 2,
      now: new Date('2026-12-04T00:03:00Z'),
    });

    expect(publishMock).not.toHaveBeenCalled();
    expect(enqueueNotificationMock).toHaveBeenCalledTimes(1);
    expect(second.outcome).toBe('delivered');
    expect(second.hasFailed).toBe(false);
    expect(second.nextRetryAt).toBeNull();
    expect(second.destinations.find(d => d.target === 'WAR_ROOM')?.status).toBe('delivered');
    expect(second.destinations.find(d => d.target === 'JIRA')?.status).toBe('suppressed');
    expect(second.destinations.find(d => d.target === 'WEBHOOK')?.status).toBe('queued');
  });

  it('marks all planned destinations suppressed when quiet hours hold delivery', async () => {
    const plan = deliverySchema.parse({
      targets: ['WAR_ROOM', 'WEBHOOK'],
      webhookUrl: 'https://hooks.example.com/squire',
      quietHours: { timezone: 'UTC', from: '00:00', to: '23:59' },
    });

    const receipt = await deliverAutoInvestigation({
      incidentId: 'inc-2',
      title: 'Quiet outage',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Cache miss** — confidence 80%',
      pack: null,
      revision: 1,
      now: new Date('2026-12-04T12:00:00Z'),
    });

    expect(receipt.outcome).toBe('quiet');
    expect(receipt.hasFailed).toBe(false);
    expect(receipt.destinations.every(d => d.status === 'suppressed' && d.reason === 'quiet_hours')).toBe(
      true
    );
    expect(publishMock).not.toHaveBeenCalled();
    expect(enqueueNotificationMock).not.toHaveBeenCalled();
  });

  it('keeps rate-limited failed destinations retryable and defers until the rate-limit reset', async () => {
    const plan = deliverySchema.parse({
      targets: ['WAR_ROOM', 'WEBHOOK'],
      webhookUrl: 'https://hooks.example.com/squire',
      maxPostsPerHour: 1,
    });

    publishMock.mockResolvedValue('delivered');
    enqueueNotificationMock.mockRejectedValueOnce(new Error('webhook down'));
    const first = await deliverAutoInvestigation({
      incidentId: 'inc-rl',
      title: 'Rate limited retry',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      attempt: 1,
      now: new Date('2026-12-04T00:01:00Z'),
    });
    expect(first.hasFailed).toBe(true);

    rateLimitMock.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: Date.parse('2026-12-04T01:00:00Z'),
      count: 2,
    });
    const deferred = await deliverAutoInvestigation({
      incidentId: 'inc-rl',
      title: 'Rate limited retry',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      onlyTargets: new Set(['WEBHOOK']),
      priorDestinations: first.destinations,
      attempt: 2,
      now: new Date('2026-12-04T00:02:00Z'),
    });

    expect(deferred.outcome).toBe('rate_limited');
    expect(deferred.hasFailed).toBe(true);
    expect(deferred.nextRetryAt).toBe('2026-12-04T01:00:00.000Z');
    expect(deferred.destinations.find(d => d.target === 'WAR_ROOM')?.status).toBe('delivered');
    expect(deferred.destinations.find(d => d.target === 'WEBHOOK')).toEqual(
      expect.objectContaining({ status: 'failed', reason: 'rate_limited' })
    );

    rateLimitMock.mockResolvedValueOnce({
      allowed: true,
      remaining: 0,
      resetAt: Date.parse('2026-12-04T02:00:00Z'),
      count: 1,
    });
    enqueueNotificationMock.mockResolvedValueOnce({ id: 'notif-rl' });
    const recovered = await deliverAutoInvestigation({
      incidentId: 'inc-rl',
      title: 'Rate limited retry',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      onlyTargets: new Set(['WEBHOOK']),
      priorDestinations: deferred.destinations,
      attempt: 3,
      now: new Date('2026-12-04T01:00:01Z'),
    });

    expect(recovered.outcome).toBe('delivered');
    expect(recovered.hasFailed).toBe(false);
    expect(recovered.nextRetryAt).toBeNull();
    expect(recovered.destinations.find(d => d.target === 'WEBHOOK')?.status).toBe('queued');
  });
});
