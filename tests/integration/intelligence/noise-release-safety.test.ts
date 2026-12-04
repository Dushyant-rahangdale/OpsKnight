import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';

const processEventHook = vi.hoisted(() => ({
  fn: null as
    | ((
        real: typeof import('@/lib/events').processEvent,
        ...args: Parameters<typeof import('@/lib/events').processEvent>
      ) => ReturnType<typeof import('@/lib/events').processEvent>)
    | null,
}));

vi.mock('@/lib/events', async () => {
  const actual = await vi.importActual<typeof import('@/lib/events')>('@/lib/events');
  return {
    ...actual,
    processEvent: (...args: Parameters<typeof actual.processEvent>) =>
      processEventHook.fn
        ? processEventHook.fn(actual.processEvent, ...args)
        : actual.processEvent(...args),
  };
});

import { processEvent, type EventPayload } from '@/lib/events';
import { INTELLIGENCE_SETTINGS_DEFAULTS } from '@/lib/intelligence/contract';
import {
  primePrePagingSnapshot,
  resetPrePagingSnapshot,
  setPrePagingDeadlineMs,
} from '@/lib/intelligence/noise-controls';
import {
  MAX_STALE_SNAPSHOT_MS,
  setPrePagingSnapshotLoader,
  refreshPrePagingSnapshot,
  peekPrePagingSnapshot,
} from '@/lib/intelligence/noise-controls/cache';
import { reversePrePagingDecision } from '@/lib/intelligence/noise-controls/decisions';
import { runtimeOperationalMetrics } from '@/lib/metrics/operational/registry';
import { disconnectNoiseLookupClient } from '@/lib/intelligence/noise-controls/lookup-client';
import { createLaneState, runIntelligenceCycle } from '@/lib/intelligence/jobs/runner';
import {
  resetNoiseSweepSchedule,
  runUnsuppressSweep,
} from '@/lib/intelligence/noise-controls/sweep';
import {
  createTestService,
  createTestUser,
  resetDatabase,
  testPrisma as db,
} from '../../helpers/test-db';

/**
 * Release safety: the ways an important alert could be hidden or left unpaged by the pre-paging noise
 * controls. Every test states the behaviour a responder relies on; a failing test is a confirmed defect.
 */
const integrationId = 'noise-safety';

beforeEach(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'))
    throw new Error('Dedicated test DB required');
  resetPrePagingSnapshot();
  resetNoiseSweepSchedule();
  setPrePagingDeadlineMs(50);
  await resetDatabase();
  await db.intelligenceSettings.create({
    data: { id: 'default', ...INTELLIGENCE_SETTINGS_DEFAULTS, enabled: true },
  });
});
afterAll(async () => {
  setPrePagingDeadlineMs(null);
  await disconnectNoiseLookupClient();
});

async function policy(serviceId: string, definition: Record<string, unknown> = {}) {
  await db.noiseControlPolicy.create({
    data: {
      scopeKey: `service:${serviceId}`,
      serviceId,
      mode: 'ON',
      definition: { schemaVersion: 1, ...definition } as Prisma.InputJsonObject,
    },
  });
  await primePrePagingSnapshot();
}

let sequence = 0;
function send(
  serviceId: string,
  overrides: Partial<EventPayload['payload']> = {},
  dedup?: string,
  action: EventPayload['event_action'] = 'trigger'
) {
  sequence += 1;
  return processEvent(
    {
      event_action: action,
      dedup_key: dedup ?? `safety-${sequence}-${Math.random().toString(36).slice(2, 8)}`,
      payload: {
        summary: 'Checkout pool exhausted',
        source: 'prometheus',
        severity: 'error',
        ...overrides,
      },
    },
    serviceId,
    integrationId
  );
}

function incidentOf(result: Awaited<ReturnType<typeof processEvent>>) {
  if (!('incident' in result) || !result.incident) throw new Error('expected an incident');
  return result.incident;
}

/** Pending paging work for the incident: a new incident queues a notification effect, a released one an escalation. */
async function pagingJobs(incidentId: string) {
  return db.backgroundJob.findMany({
    where: {
      payload: { path: ['incidentId'], equals: incidentId },
      OR: [
        { type: 'ESCALATION', status: 'PENDING' },
        { payload: { path: ['effect'], equals: 'TRIGGER_ESCALATION_NOTIFICATIONS' } },
      ],
    },
    select: { scheduledAt: true },
  });
}

const activeWindow = (serviceId: string, extra: Record<string, unknown> = {}) =>
  db.noiseMaintenanceWindow.create({
    data: {
      name: 'Patching',
      scope: 'SERVICE',
      serviceId,
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 3_600_000),
      effect: 'SUPPRESS',
      ...extra,
    },
  });

const matchAll = [{ field: 'source', op: 'contains', value: 'prom' }];

describe('critical alerts are not hidden by static controls (N1)', () => {
  it('pages a critical alert inside a suppressing maintenance window', async () => {
    const service = await createTestService('Checkout');
    await activeWindow(service.id);
    await policy(service.id);
    const incident = incidentOf(await send(service.id, { severity: 'critical' }));
    expect(incident.urgency).toBe('HIGH');
    expect(incident.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toHaveLength(1);
  });

  it('pages a critical alert matching a suppression rule', async () => {
    const service = await createTestService('Checkout');
    await db.suppressionRule.create({
      data: { name: 'Everything from prometheus', matchers: matchAll, effect: 'SUPPRESS' },
    });
    await policy(service.id);
    const incident = incidentOf(await send(service.id, { severity: 'critical' }));
    expect(incident.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toHaveLength(1);
  });

  it('pages a critical alert matching an orchestration DROP', async () => {
    const service = await createTestService('Checkout');
    await policy(service.id, {
      orchestration: {
        rules: [
          {
            id: 'drop-prom',
            name: 'Drop prometheus',
            conditions: matchAll,
            actions: [{ type: 'DROP' }],
          },
        ],
      },
    });
    const result = await send(service.id, { severity: 'critical' });
    expect(result.action).not.toBe('dropped');
    const incident = incidentOf(result);
    expect(incident.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toHaveLength(1);
  });

  it('still suppresses a non-critical alert in the same window', async () => {
    const service = await createTestService('Checkout');
    await activeWindow(service.id);
    await policy(service.id);
    const result = await send(service.id, { severity: 'warning' });
    expect(result.action).toBe('suppressed');
  });
});

describe('the critical guard can be opted out of, per control', () => {
  it('suppresses a critical alert in a window that covers critical', async () => {
    const service = await createTestService('Checkout');
    await activeWindow(service.id, { coversCritical: true });
    await policy(service.id);
    const result = await send(service.id, { severity: 'critical' });
    expect(result.action).toBe('suppressed');
  });

  it('suppresses a critical alert matching a rule that covers critical', async () => {
    const service = await createTestService('Checkout');
    await db.suppressionRule.create({
      data: { name: 'Everything', matchers: matchAll, effect: 'SUPPRESS', coversCritical: true },
    });
    await policy(service.id);
    expect((await send(service.id, { severity: 'critical' })).action).toBe('suppressed');
  });

  it('drops a critical alert matching an orchestration DROP that covers critical', async () => {
    const service = await createTestService('Checkout');
    await policy(service.id, {
      orchestration: {
        rules: [
          {
            id: 'drop-prom',
            name: 'Drop prometheus',
            coversCritical: true,
            conditions: matchAll,
            actions: [{ type: 'DROP' }],
          },
        ],
      },
    });
    expect((await send(service.id, { severity: 'critical' })).action).toBe('dropped');
  });

  it('does not downgrade a critical alert in a downgrade window', async () => {
    const service = await createTestService('Checkout');
    await activeWindow(service.id, { effect: 'DOWNGRADE', downgradeUrgency: 'LOW' });
    await policy(service.id);
    const incident = incidentOf(await send(service.id, { severity: 'critical' }));
    expect(incident.urgency).toBe('HIGH');
  });
});

describe('a worse alert on a suppressed incident is paged (N3)', () => {
  it('pages when the same dedup key re-fires as critical', async () => {
    const service = await createTestService('Checkout');
    await db.suppressionRule.create({
      data: {
        name: 'Quiet warnings',
        matchers: [{ field: 'severity', op: 'equals', value: 'warning' }],
        effect: 'SUPPRESS',
      },
    });
    await policy(service.id);
    const first = await send(service.id, { severity: 'warning' }, 'same-key');
    const suppressed = incidentOf(first);
    expect(suppressed.status).toBe('SUPPRESSED');

    const second = await send(service.id, { severity: 'critical' }, 'same-key');
    const after = await db.incident.findUniqueOrThrow({ where: { id: incidentOf(second).id } });
    expect(after.urgency).toBe('HIGH');
    expect(after.status).not.toBe('SUPPRESSED');
    expect(await pagingJobs(after.id)).toHaveLength(1);
  });
});

describe('an orchestration SUPPRESS is released when its rule goes away (N4)', () => {
  it('pages the still-firing alert after the rule is disabled', async () => {
    const service = await createTestService('Checkout');
    const rule = {
      id: 'quiet-prom',
      name: 'Quiet prometheus',
      conditions: matchAll,
      actions: [{ type: 'SUPPRESS' }],
    };
    await policy(service.id, { orchestration: { rules: [rule] } });
    const incident = incidentOf(await send(service.id, { severity: 'warning' }));
    expect(incident.status).toBe('SUPPRESSED');

    await db.noiseControlPolicy.update({
      where: { scopeKey: `service:${service.id}` },
      data: {
        definition: {
          schemaVersion: 1,
          orchestration: { rules: [{ ...rule, enabled: false }] },
        } as Prisma.InputJsonObject,
        revision: { increment: 1 },
      },
    });
    await primePrePagingSnapshot();
    await runUnsuppressSweep({ maxDbMs: 5_000 }, { now: new Date(Date.now() + 60_000) });

    const after = await db.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(after.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toHaveLength(1);
  });
});

describe('a dropped alert does not swallow its re-fire (N9)', () => {
  it('pages when the alert fires again after a DROP and its resolve', async () => {
    const service = await createTestService('Checkout');
    await policy(service.id, {
      orchestration: {
        rules: [
          {
            id: 'drop-warning',
            name: 'Drop warnings',
            conditions: [{ field: 'severity', op: 'equals', value: 'warning' }],
            actions: [{ type: 'DROP' }],
          },
        ],
      },
    });
    const dropped = await send(service.id, { severity: 'warning' }, 'flappy');
    expect(dropped.action).toBe('dropped');
    await send(service.id, { severity: 'warning' }, 'flappy', 'resolve');

    // The rule is switched off (the operator decides these alerts matter), then the alert fires again.
    await db.noiseControlPolicy.update({
      where: { scopeKey: `service:${service.id}` },
      data: { definition: { schemaVersion: 1 } as Prisma.InputJsonObject },
    });
    await primePrePagingSnapshot();
    const again = await send(service.id, { severity: 'warning' }, 'flappy');
    const incident = incidentOf(again);
    expect(incident.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toHaveLength(1);
  });
});

describe('overlapping windows give one stable answer (N7)', () => {
  it('lets a SUPPRESS window win over a DOWNGRADE window, whatever the row order', async () => {
    const service = await createTestService('Checkout');
    await activeWindow(service.id, {
      name: 'Downgrade',
      effect: 'DOWNGRADE',
      downgradeUrgency: 'LOW',
    });
    await activeWindow(service.id, { name: 'Suppress' });
    await policy(service.id);
    const results = [] as string[];
    for (let i = 0; i < 3; i += 1) {
      results.push((await send(service.id, { severity: 'warning' })).action);
    }
    expect(new Set(results).size).toBe(1);
  });
});

describe('the audit trail never beats paging (N11)', () => {
  afterEach(async () => {
    await db.$executeRawUnsafe(
      'DROP TRIGGER IF EXISTS fail_decision_insert ON "PrePagingDecision"'
    );
    await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS fail_decision_insert()');
  });

  it('still opens and pages the incident when recording a shadow decision fails', async () => {
    const service = await createTestService('Checkout');
    await activeWindow(service.id);
    await db.noiseControlPolicy.create({
      data: {
        scopeKey: `service:${service.id}`,
        serviceId: service.id,
        mode: 'SHADOW',
        definition: { schemaVersion: 1 } as Prisma.InputJsonObject,
      },
    });
    await primePrePagingSnapshot();
    await db.$executeRawUnsafe(`CREATE FUNCTION fail_decision_insert() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'decision table unavailable'; END; $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER fail_decision_insert BEFORE INSERT ON "PrePagingDecision"
      FOR EACH ROW EXECUTE FUNCTION fail_decision_insert()`);

    const incident = incidentOf(await send(service.id, { severity: 'warning' }));
    expect(incident.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toHaveLength(1);
  });
});

describe('suppressed incidents are released even with Intelligence switched off (N5)', () => {
  it('pages the still-firing alert after its window ends, when the master switch is off', async () => {
    const service = await createTestService('Checkout');
    const window = await activeWindow(service.id);
    await policy(service.id);
    const incident = incidentOf(await send(service.id, { severity: 'warning' }));
    expect(incident.status).toBe('SUPPRESSED');

    await db.intelligenceSettings.update({ where: { id: 'default' }, data: { enabled: false } });
    await db.noiseMaintenanceWindow.update({
      where: { id: window.id },
      data: { startsAt: new Date(Date.now() - 7_200_000), endsAt: new Date(Date.now() - 1_000) },
    });
    resetNoiseSweepSchedule();
    await runIntelligenceCycle(createLaneState(), { getCriticalLagMs: async () => 0 });

    const after = await db.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(after.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toHaveLength(1);
  });
});

describe('a hung snapshot refresh cannot freeze the policy (N12)', () => {
  afterEach(() => {
    vi.useRealTimers();
    setPrePagingSnapshotLoader(null);
  });

  it('abandons a refresh that never answers, counts it, and lets the next one load', async () => {
    const service = await createTestService('Checkout');
    await policy(service.id);
    const before = peekPrePagingSnapshot();
    expect(before).not.toBeNull();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    setPrePagingSnapshotLoader(() => new Promise(() => {})); // the database read hangs
    const hung = refreshPrePagingSnapshot();
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await hung).toBe(before); // the old snapshot stays in use
    const failures = runtimeOperationalMetrics().get(
      'opsknight_prepaging_snapshot_refresh_failures_total'
    );
    expect(failures?.[0]?.value).toBeGreaterThanOrEqual(1);

    // The database answers again: the next refresh is not blocked by the abandoned one.
    vi.useRealTimers();
    setPrePagingSnapshotLoader(null);
    await db.noiseMaintenanceWindow.create({
      data: {
        name: 'Later',
        scope: 'ALL',
        startsAt: new Date(Date.now() - 1_000),
        endsAt: new Date(Date.now() + 3_600_000),
        effect: 'SUPPRESS',
      },
    });
    const fresh = await refreshPrePagingSnapshot();
    expect(fresh?.windows).toHaveLength(1);
  });
});

describe('a re-fire honours the opt-in of the control that suppressed the incident', () => {
  it('keeps a window-suppressed incident suppressed when it re-fires as critical and the window covers critical', async () => {
    const service = await createTestService('Checkout');
    await activeWindow(service.id, { coversCritical: true });
    await policy(service.id);
    const first = incidentOf(await send(service.id, { severity: 'warning' }, 'same-key'));
    expect(first.status).toBe('SUPPRESSED');

    const second = await send(service.id, { severity: 'critical' }, 'same-key');
    const after = await db.incident.findUniqueOrThrow({ where: { id: incidentOf(second).id } });
    expect(after.status).toBe('SUPPRESSED');
    expect(await pagingJobs(after.id)).toHaveLength(0);
  });

  it('keeps an orchestration-suppressed incident suppressed when its rule covers critical', async () => {
    const service = await createTestService('Checkout');
    await policy(service.id, {
      orchestration: {
        rules: [
          {
            id: 'quiet-prom',
            name: 'Quiet prometheus',
            coversCritical: true,
            conditions: matchAll,
            actions: [{ type: 'SUPPRESS' }],
          },
        ],
      },
    });
    const first = incidentOf(await send(service.id, { severity: 'warning' }, 'same-key'));
    expect(first.status).toBe('SUPPRESSED');
    await send(service.id, { severity: 'critical' }, 'same-key');
    const after = await db.incident.findUniqueOrThrow({ where: { id: first.id } });
    expect(after.status).toBe('SUPPRESSED');
  });
});

describe('a critical re-fire releases only a hold noise controls still own', () => {
  it('leaves a manual suppression alone', async () => {
    const service = await createTestService('Checkout');
    await activeWindow(service.id);
    await policy(service.id);
    const first = incidentOf(await send(service.id, { severity: 'warning' }, 'same-key'));
    expect(first.status).toBe('SUPPRESSED');
    // A person took over the hold: it is no longer the noise control's pause.
    await db.incidentSlaPause.updateMany({
      where: { incidentId: first.id },
      data: { reason: 'SUPPRESS' },
    });

    await send(service.id, { severity: 'critical' }, 'same-key');
    const after = await db.incident.findUniqueOrThrow({ where: { id: first.id } });
    expect(after.status).toBe('SUPPRESSED');
    expect(await pagingJobs(first.id)).toHaveLength(0);
  });

  it('pages when the covering window has ended, even though it had the opt-in', async () => {
    const service = await createTestService('Checkout');
    const window = await activeWindow(service.id, { coversCritical: true });
    await policy(service.id);
    const first = incidentOf(await send(service.id, { severity: 'warning' }, 'same-key'));
    expect(first.status).toBe('SUPPRESSED');
    await db.noiseMaintenanceWindow.update({
      where: { id: window.id },
      data: { startsAt: new Date(Date.now() - 7_200_000), endsAt: new Date(Date.now() - 1_000) },
    });

    await send(service.id, { severity: 'critical' }, 'same-key');
    const after = await db.incident.findUniqueOrThrow({ where: { id: first.id } });
    expect(after.status).toBe('OPEN');
    expect(await pagingJobs(first.id)).toHaveLength(1);
  });

  it('pages when the covering suppression rule has been disabled', async () => {
    const service = await createTestService('Checkout');
    const rule = await db.suppressionRule.create({
      data: {
        name: 'Quiet warnings',
        matchers: [{ field: 'severity', op: 'equals', value: 'warning' }],
        effect: 'SUPPRESS',
        coversCritical: true,
      },
    });
    await policy(service.id);
    const first = incidentOf(await send(service.id, { severity: 'warning' }, 'same-key'));
    expect(first.status).toBe('SUPPRESSED');
    await db.suppressionRule.update({ where: { id: rule.id }, data: { enabled: false } });

    await send(service.id, { severity: 'critical' }, 'same-key');
    const after = await db.incident.findUniqueOrThrow({ where: { id: first.id } });
    expect(after.status).toBe('OPEN');
  });
});

describe('a service policy replaces the global one for the release sweep', () => {
  it('pages a global-rule suppression once the service has its own policy without that rule', async () => {
    const service = await createTestService('Checkout');
    await db.noiseControlPolicy.create({
      data: {
        scopeKey: 'global',
        serviceId: null,
        mode: 'ON',
        definition: {
          schemaVersion: 1,
          orchestration: {
            rules: [
              {
                id: 'quiet-prom',
                name: 'Quiet prometheus',
                conditions: matchAll,
                actions: [{ type: 'SUPPRESS' }],
              },
            ],
          },
        } as Prisma.InputJsonObject,
      },
    });
    await primePrePagingSnapshot();
    const incident = incidentOf(await send(service.id, { severity: 'warning' }));
    expect(incident.status).toBe('SUPPRESSED');

    // The service gets its own policy, which no longer carries that rule: the global one stops applying to it.
    await policy(service.id);
    await runUnsuppressSweep({ maxDbMs: 5_000 }, { now: new Date(Date.now() + 60_000) });
    const after = await db.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(after.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toHaveLength(1);
  });
});

describe('stale snapshot eviction and retryable reversal', () => {
  afterEach(() => {
    processEventHook.fn = null;
    vi.restoreAllMocks();
    setPrePagingSnapshotLoader(null);
  });

  it('fails open and pages once when a replica fails to refresh a stale ON policy', async () => {
    const service = await createTestService('Degraded replica');
    await db.noiseMaintenanceWindow.create({
      data: {
        name: 'Stale suppress',
        scope: 'SERVICE',
        serviceId: service.id,
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3_600_000),
        effect: 'SUPPRESS',
      },
    });
    await policy(service.id);
    const loaded = peekPrePagingSnapshot()!;
    expect(loaded).not.toBeNull();

    // Advance past MAX_STALE_SNAPSHOT_MS while replica DB refresh rejects -> snapshot evicts and fails open.
    const nowSpy = vi
      .spyOn(Date, 'now')
      .mockReturnValue(loaded.loadedAt + MAX_STALE_SNAPSHOT_MS + 1_000);
    setPrePagingSnapshotLoader(() => Promise.reject(new Error('db unreachable')));
    await expect(refreshPrePagingSnapshot()).resolves.toBeNull();
    nowSpy.mockRestore();

    const paged = incidentOf(await send(service.id, { severity: 'warning' }, 'replica-fail-open'));
    expect(paged.status).toBe('OPEN');
    expect(await pagingJobs(paged.id)).toHaveLength(1);
  });

  it('makes a failed first reversal replay retryable without duplicate incidents or pages', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const service = await createTestService('Reverse retry');
    await db.noiseControlPolicy.create({
      data: {
        scopeKey: `service:${service.id}`,
        serviceId: service.id,
        mode: 'ON',
        definition: {
          schemaVersion: 1,
          orchestration: {
            rules: [
              {
                id: 'drop-probe',
                name: 'Drop probe',
                conditions: matchAll,
                actions: [{ type: 'DROP' }],
              },
            ],
          },
        } as Prisma.InputJsonObject,
      },
    });
    await primePrePagingSnapshot();
    const dropped = await send(service.id, { severity: 'warning' }, 'drop-1');
    expect(dropped).toMatchObject({ action: 'dropped' });
    const decision = await db.prePagingDecision.findFirstOrThrow({
      where: { serviceId: service.id, action: 'DROP' },
    });

    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION fail_reverse_incident() RETURNS trigger AS $$
      BEGIN
        IF NEW."serviceId" = '${service.id}' THEN RAISE EXCEPTION 'simulated replay outage'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(
      `CREATE TRIGGER fail_reverse_incident BEFORE INSERT ON "Incident" FOR EACH ROW EXECUTE FUNCTION fail_reverse_incident()`
    );
    try {
      await expect(
        reversePrePagingDecision(decision.id, { actorId: admin.id, source: 'UI' })
      ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER fail_reverse_incident ON "Incident"`);
      await db.$executeRawUnsafe(`DROP FUNCTION fail_reverse_incident()`);
    }

    // Reversal claim was released on failed replay, and zero duplicate incidents exist.
    expect(await db.incident.count({ where: { serviceId: service.id } })).toBe(0);
    expect(
      (await db.prePagingDecision.findUniqueOrThrow({ where: { id: decision.id } })).reversedAt
    ).toBeNull();

    const retried = await reversePrePagingDecision(decision.id, { actorId: admin.id, source: 'UI' });
    if (retried.outcome !== 'reversed' || !retried.incidentId)
      throw new Error('expected reversed incident');
    expect(await db.incident.count({ where: { serviceId: service.id } })).toBe(1);
    expect(await pagingJobs(retried.incidentId!)).toHaveLength(1);

    // Repeating Reverse once succeeded is a no-op with zero extra incidents or pages.
    expect(await reversePrePagingDecision(decision.id, { actorId: admin.id, source: 'UI' })).toEqual(
      { outcome: 'already_reversed' }
    );
    expect(await db.incident.count({ where: { serviceId: service.id } })).toBe(1);
    expect(await pagingJobs(retried.incidentId!)).toHaveLength(1);
  });

  it('recovers safely when the worker crashes mid-reversal before or after creating the incident', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const service = await createTestService('Reverse crash safety');
    await db.noiseControlPolicy.create({
      data: {
        scopeKey: `service:${service.id}`,
        serviceId: service.id,
        mode: 'ON',
        definition: {
          schemaVersion: 1,
          orchestration: {
            rules: [
              {
                id: 'drop-probe',
                name: 'Drop probe',
                conditions: matchAll,
                actions: [{ type: 'DROP' }],
              },
            ],
          },
        } as Prisma.InputJsonObject,
      },
    });
    await primePrePagingSnapshot();
    const dropped = await send(service.id, { severity: 'warning' }, 'crash-drop-1');
    expect(dropped).toMatchObject({ action: 'dropped' });
    const decision = await db.prePagingDecision.findFirstOrThrow({
      where: { serviceId: service.id, action: 'DROP' },
    });

    // Case 1: Worker claimed pending reversal lease and died BEFORE calling processEvent -> expired lease reclaims cleanly.
    await db.prePagingDecision.update({
      where: { id: decision.id },
      data: {
        evidence: {
          ...(decision.evidence as Record<string, unknown>),
          reversal: {
            state: 'pending',
            leaseId: 'crashed-worker-1',
            actorId: admin.id,
            claimedAt: new Date(Date.now() - 60_000).toISOString(),
            expiresAt: new Date(Date.now() - 30_000).toISOString(),
          },
        } as Prisma.InputJsonObject,
      },
    });
    expect(
      (await db.prePagingDecision.findUniqueOrThrow({ where: { id: decision.id } })).reversedAt
    ).toBeNull();

    const recovered = await reversePrePagingDecision(decision.id, {
      actorId: admin.id,
      source: 'UI',
    });
    expect(recovered.outcome).toBe('reversed');
    if (recovered.outcome !== 'reversed' || !recovered.incidentId) {
      throw new Error('Expected recovered reversal incident');
    }
    expect(await db.incident.count({ where: { serviceId: service.id } })).toBe(1);
    expect(await pagingJobs(recovered.incidentId)).toHaveLength(1);
    expect(
      (await db.prePagingDecision.findUniqueOrThrow({ where: { id: decision.id } })).reversedAt
    ).not.toBeNull();

    // Case 2: Second decision where worker crashed AFTER processEvent created the reversal incident BEFORE finalizing reversedAt.
    const dropped2 = await send(service.id, { severity: 'warning' }, 'crash-drop-2');
    expect(dropped2).toMatchObject({ action: 'dropped' });
    const decision2 = await db.prePagingDecision.findFirstOrThrow({
      where: { serviceId: service.id, action: 'DROP', id: { not: decision.id } },
    });
    const alert2 = await db.alert.findUniqueOrThrow({ where: { id: decision2.alertId! } });
    const replayDedupKey = `${alert2.dedupKey ?? decision2.id}:ungrouped:${decision2.id}`;
    const preCreated = await processEvent(
      {
        event_action: 'trigger',
        dedup_key: replayDedupKey,
        payload: { summary: 'Created before crash', source: 'noise-controls', severity: 'warning' },
      },
      service.id,
      'noise-controls:ungroup'
    );
    const preCreatedIncident = incidentOf(preCreated);
    await db.prePagingDecision.update({
      where: { id: decision2.id },
      data: {
        evidence: {
          ...(decision2.evidence as Record<string, unknown>),
          reversal: {
            state: 'pending',
            leaseId: 'crashed-worker-2',
            actorId: admin.id,
            claimedAt: new Date(Date.now() - 60_000).toISOString(),
            expiresAt: new Date(Date.now() - 30_000).toISOString(),
          },
        } as Prisma.InputJsonObject,
      },
    });

    const linkedRecovery = await reversePrePagingDecision(decision2.id, {
      actorId: admin.id,
      source: 'UI',
    });
    expect(linkedRecovery).toEqual({ outcome: 'reversed', incidentId: preCreatedIncident.id });
    expect(await db.incident.count({ where: { id: preCreatedIncident.id } })).toBe(1);
    expect(await pagingJobs(preCreatedIncident.id)).toHaveLength(1);
  });

  it('prevents concurrent reversals from creating duplicate incidents or pages', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const service = await createTestService('Reverse concurrent safety');
    await db.noiseControlPolicy.create({
      data: {
        scopeKey: `service:${service.id}`,
        serviceId: service.id,
        mode: 'ON',
        definition: {
          schemaVersion: 1,
          orchestration: {
            rules: [
              {
                id: 'drop-probe',
                name: 'Drop probe',
                conditions: matchAll,
                actions: [{ type: 'DROP' }],
              },
            ],
          },
        } as Prisma.InputJsonObject,
      },
    });
    await primePrePagingSnapshot();
    await send(service.id, { severity: 'warning' }, 'concurrent-drop-1');
    const decision = await db.prePagingDecision.findFirstOrThrow({
      where: { serviceId: service.id, action: 'DROP' },
    });

    const outcomes = await Promise.all([
      reversePrePagingDecision(decision.id, { actorId: admin.id, source: 'UI' }),
      reversePrePagingDecision(decision.id, { actorId: admin.id, source: 'UI' }),
    ]);

    expect(outcomes.some(o => o.outcome === 'reversed')).toBe(true);
    expect(outcomes.filter(o => o.outcome === 'reversed')).toHaveLength(1);
    expect(outcomes.filter(o => o.outcome === 'already_reversed')).toHaveLength(1);
    expect(await db.incident.count({ where: { serviceId: service.id } })).toBe(1);
  });

  it('fences reversal completion and audit logging to the current lease owner after lease takeover', async () => {
    const adminA = await createTestUser({ role: 'ADMIN' });
    const adminB = await createTestUser({ role: 'ADMIN' });
    const service = await createTestService('Reverse lease fencing');
    await db.noiseControlPolicy.create({
      data: {
        scopeKey: `service:${service.id}`,
        serviceId: service.id,
        mode: 'ON',
        definition: {
          schemaVersion: 1,
          orchestration: {
            rules: [
              {
                id: 'drop-probe',
                name: 'Drop probe',
                conditions: matchAll,
                actions: [{ type: 'DROP' }],
              },
            ],
          },
        } as Prisma.InputJsonObject,
      },
    });
    await primePrePagingSnapshot();
    await send(service.id, { severity: 'warning' }, 'lease-fence-1');
    await send(service.id, { severity: 'warning' }, 'lease-fence-2');
    const decisions = await db.prePagingDecision.findMany({
      where: { serviceId: service.id, action: 'DROP' },
      orderBy: { createdAt: 'asc' },
    });
    expect(decisions).toHaveLength(2);
    const [decision1, decision2] = decisions;

    const deferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>(r => {
        resolve = r;
      });
      return { promise, resolve };
    };

    // Case 1: Worker A's lease expires -> Worker B takes over -> A resumes BEFORE B finishes.
    // A must fail the lease fence (neither finalizing nor writing an audit record), while B completes.
    const t0 = new Date('2026-12-01T12:00:00.000Z');
    const tExpired = new Date(t0.getTime() + 20_000);
    const aEntered = deferred();
    const aResume = deferred();
    const bEntered = deferred();
    const bResume = deferred();
    let calls = 0;
    processEventHook.fn = async (real, ...args) => {
      calls += 1;
      if (calls === 1) {
        aEntered.resolve();
        await aResume.promise;
        return real(...args);
      }
      if (calls === 2) {
        bEntered.resolve();
        await bResume.promise;
        return real(...args);
      }
      return real(...args);
    };

    const workerA1 = reversePrePagingDecision(
      decision1.id,
      { actorId: adminA.id, source: 'UI' },
      { now: t0 }
    );
    await aEntered.promise;

    const workerB1 = reversePrePagingDecision(
      decision1.id,
      { actorId: adminB.id, source: 'UI' },
      { now: tExpired }
    );
    await bEntered.promise;

    // Resume stale Worker A first while B actively holds the new pending lease.
    aResume.resolve();
    await expect(workerA1).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

    const beforeBFinishes = await db.prePagingDecision.findUniqueOrThrow({
      where: { id: decision1.id },
    });
    expect(beforeBFinishes.reversedAt).toBeNull();
    expect(beforeBFinishes.reversedById).toBeNull();
    expect(
      await db.auditLog.count({
        where: {
          action: 'intelligence.noise.decision.reversed',
          entityId: `prepaging-decision:${decision1.id}`,
        },
      })
    ).toBe(0);

    // Resume current owner Worker B: B finalizes and records the sole audit entry.
    bResume.resolve();
    const resB1 = await workerB1;
    expect(resB1.outcome).toBe('reversed');

    const final1 = await db.prePagingDecision.findUniqueOrThrow({ where: { id: decision1.id } });
    expect(final1.reversedAt).not.toBeNull();
    expect(final1.reversedById).toBe(adminB.id);
    const audits1 = await db.auditLog.findMany({
      where: {
        action: 'intelligence.noise.decision.reversed',
        entityId: `prepaging-decision:${decision1.id}`,
      },
    });
    expect(audits1).toHaveLength(1);
    expect(audits1[0].actorId).toBe(adminB.id);

    // Case 2: Worker A's lease expires -> Worker B completes first -> stale A resumes later.
    const a2Entered = deferred();
    const a2Resume = deferred();
    let calls2 = 0;
    processEventHook.fn = async (real, ...args) => {
      calls2 += 1;
      if (calls2 === 1) {
        a2Entered.resolve();
        await a2Resume.promise;
        return real(...args);
      }
      return real(...args);
    };

    const workerA2 = reversePrePagingDecision(
      decision2.id,
      { actorId: adminA.id, source: 'UI' },
      { now: t0 }
    );
    await a2Entered.promise;

    const resB2 = await reversePrePagingDecision(
      decision2.id,
      { actorId: adminB.id, source: 'UI' },
      { now: tExpired }
    );
    expect(resB2.outcome).toBe('reversed');

    a2Resume.resolve();
    expect(await workerA2).toEqual({ outcome: 'already_reversed' });

    const final2 = await db.prePagingDecision.findUniqueOrThrow({ where: { id: decision2.id } });
    expect(final2.reversedById).toBe(adminB.id);
    const audits2 = await db.auditLog.findMany({
      where: {
        action: 'intelligence.noise.decision.reversed',
        entityId: `prepaging-decision:${decision2.id}`,
      },
    });
    expect(audits2).toHaveLength(1);
    expect(audits2[0].actorId).toBe(adminB.id);
  });
});
