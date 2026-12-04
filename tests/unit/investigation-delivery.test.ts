import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  note: null as { content: unknown; generation: number } | null,
  jobs: 0,
  notifications: [] as unknown[],
  fail: false,
  advanceDuringHandoff: false,
  deferredUntil: null as Date | null,
}));
vi.mock('@/lib/prisma', () => {
  const db = {
    incident: { findUnique: vi.fn(async () => ({ status: 'OPEN' })) },
    squireProactiveNote: {
      upsert: vi.fn(
        async (args: {
          create: { content: unknown; generation: number };
          update: { content: unknown; generation: number };
        }) => {
          state.note = state.note ? args.update : args.create;
          return state.note;
        }
      ),
      updateMany: vi.fn(
        async (args: { where: { generation: number }; data: { content: unknown } }) => {
          if (state.note?.generation !== args.where.generation) return { count: 0 };
          state.note.content = args.data.content;
          return { count: 1 };
        }
      ),
      findUnique: vi.fn(async () => state.note),
      deleteMany: vi.fn(async (args: { where: { generation: number } }) => {
        if (state.note?.generation !== args.where.generation) return { count: 0 };
        state.note = null;
        return { count: 1 };
      }),
    },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
  };
  return { default: db };
});
vi.mock('@/lib/intelligence/jobs/work-queue', () => ({
  WORK_KINDS: { RETRY_INVESTIGATION_DELIVERY: 'RETRY_INVESTIGATION_DELIVERY' },
  deferWorkItem: async (_kind: string, _id: string, until: Date) => {
    state.deferredUntil = until;
    return true;
  },
  enqueueWorkItems: async () => {
    state.jobs += 1;
    return 1;
  },
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock('@/lib/env-validation', () => ({ getBaseUrl: () => 'https://opsknight.test' }));
vi.mock('@/lib/notification-control-plane', () => ({
  enqueueCentralNotification: async (input: unknown) => {
    state.notifications.push(input);
    if (state.advanceDuringHandoff && state.note)
      state.note = {
        content: { ...(state.note.content as Record<string, unknown>), revision: 2 },
        generation: 2,
      };
    if (state.fail) throw new Error('handoff failed');
  },
}));
import {
  deliverAutoInvestigation,
  retryInvestigationDelivery,
  type DeliveryInput,
} from '@/lib/intelligence/auto-investigation/deliver';
import { deliverySchema } from '@/lib/intelligence/auto-investigation/contract';
const input: DeliveryInput = {
  incidentId: 'incident',
  title: 'Checkout errors',
  depth: 'EVIDENCE',
  answer: null,
  revision: 1,
  plan: deliverySchema.parse({
    targets: ['CHANNEL'],
    channel: { provider: 'SLACK', channel: 'C123' },
    content: 'SUMMARY',
  }),
  pack: {
    v: 1,
    generatedAt: '2026-12-01T10:05:00.000Z',
    window: { start: '2026-12-01T10:00:00.000Z', end: '2026-12-01T10:05:00.000Z' },
    baselineWindow: null,
    resolution: { service: 'checkout', env: 'prod', entity: null, source: 'DATADOG' },
    sections: [
      {
        recipeId: 'errors',
        signal: 'golden',
        label: 'Error rate',
        connection: null,
        binding: 'BUILT_IN',
        status: 'ok',
        unit: '%',
        metric: { mean: 1, last: 1, max: 1 },
        summary: '1% error rate',
      },
    ],
    missing: [],
    digest: 'fixture',
  },
};
beforeEach(() => {
  state.note = null;
  state.jobs = 0;
  state.notifications = [];
  state.fail = false;
  state.advanceDuringHandoff = false;
  state.deferredUntil = null;
});
describe('notification handoff durability', () => {
  it('queues a retry record before handing off and clears it on success', async () => {
    expect(await deliverAutoInvestigation(input)).toBe('delivered');
    expect(state.jobs).toBe(1);
    expect(state.note).toBeNull();
    expect(state.notifications).toHaveLength(1);
  });
  it('retains a failed handoff, retries the same event key, and keeps the existing brief', async () => {
    state.fail = true;
    expect(await deliverAutoInvestigation(input)).toBe('retry_pending');
    expect(state.note).not.toBeNull();
    expect(input.pack?.sections[0].summary).toBe('1% error rate');
    state.fail = false;
    await retryInvestigationDelivery('incident');
    expect(state.note).toBeNull();
    expect(state.jobs).toBe(1);
    expect(state.notifications[0]).toMatchObject({
      eventKey: 'squire-auto-investigation:incident:1:channel:C123',
    });
    expect(state.notifications[1]).toMatchObject({
      eventKey: 'squire-auto-investigation:incident:1:channel:C123',
    });
  });
  it('failed retries remain retryable without scheduling an endless stream of new jobs', async () => {
    state.fail = true;
    await deliverAutoInvestigation(input);
    await expect(retryInvestigationDelivery('incident')).rejects.toThrow(
      'Delivery handoff pending'
    );
    expect(state.jobs).toBe(1);
    expect(state.note).not.toBeNull();
  });
  it('a stale failed retry cannot overwrite a newer brief delivery', async () => {
    state.fail = true;
    await deliverAutoInvestigation(input);
    state.advanceDuringHandoff = true;
    await retryInvestigationDelivery('incident');
    expect(state.note?.generation).toBe(2);
    expect(state.note?.content).toMatchObject({ revision: 2 });
  });

  it('quiet hours defer an already failed handoff without deleting its retry record', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-04T11:59:00Z'));
      state.fail = true;
      const quietInput = {
        ...input,
        plan: { ...input.plan, quietHours: { timezone: 'UTC', from: '12:00', to: '13:00' } },
      };
      await deliverAutoInvestigation(quietInput);
      vi.setSystemTime(new Date('2026-12-04T12:01:00Z'));
      state.fail = false;
      await retryInvestigationDelivery('incident');
      expect(state.note).not.toBeNull();
      expect(state.deferredUntil?.toISOString()).toBe('2026-12-04T13:01:00.000Z');
      expect(state.notifications).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
