import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { INTELLIGENCE_SETTINGS_DEFAULTS } from '@/lib/intelligence/contract';
import {
  primePrePagingSnapshot,
  resetPrePagingSnapshot,
  setPrePagingDeadlineMs,
} from '@/lib/intelligence/noise-controls';
import { createHeartbeatMonitor } from '@/lib/intelligence/noise-controls/manage';
import {
  recordHeartbeat,
  sweepHeartbeatMonitors,
} from '@/lib/intelligence/noise-controls/heartbeats';
import { disconnectNoiseLookupClient } from '@/lib/intelligence/noise-controls/lookup-client';
import {
  createTestService,
  createTestUser,
  resetDatabase,
  testPrisma as db,
} from '../../helpers/test-db';

/**
 * A heartbeat is a dead-man's switch: silence must raise an incident that pages, and a ping must close it.
 * Nothing exercised this end to end before.
 */
let actorId = '';
beforeEach(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'))
    throw new Error('Dedicated test DB required');
  resetPrePagingSnapshot();
  setPrePagingDeadlineMs(50);
  await resetDatabase();
  await db.intelligenceSettings.create({
    data: { id: 'default', ...INTELLIGENCE_SETTINGS_DEFAULTS, enabled: true },
  });
  actorId = (await createTestUser({ role: 'ADMIN' })).id;
});
afterAll(async () => {
  setPrePagingDeadlineMs(null);
  await disconnectNoiseLookupClient();
});

const actor = () => ({ actorId, source: 'UI' as const });

async function monitor(serviceId: string, urgency: 'LOW' | 'MEDIUM' | 'HIGH' = 'MEDIUM') {
  return createHeartbeatMonitor(
    { name: 'Nightly backup', serviceId, intervalSeconds: 60, graceSeconds: 30, urgency },
    actor()
  );
}

const pagingJobs = (incidentId: string) =>
  db.backgroundJob.count({
    where: {
      payload: { path: ['incidentId'], equals: incidentId },
      OR: [
        { type: 'ESCALATION', status: 'PENDING' },
        { payload: { path: ['effect'], equals: 'TRIGGER_ESCALATION_NOTIFICATIONS' } },
      ],
    },
  });

describe('heartbeat monitors', () => {
  it('raises nothing before the interval and grace have passed', async () => {
    const service = await createTestService('Backups');
    const { monitor: created } = await monitor(service.id);
    const soon = new Date(created.createdAt.getTime() + 80_000);
    expect(await sweepHeartbeatMonitors(soon)).toMatchObject({ raised: 0, missing: 0, late: 1 });
  });

  it('raises a paged incident when the pings stop, once, and resolves it on the next ping', async () => {
    const service = await createTestService('Backups');
    const { monitor: created, token } = await monitor(service.id);
    const late = new Date(created.createdAt.getTime() + 120_000);

    expect(await sweepHeartbeatMonitors(late)).toMatchObject({ missing: 1, raised: 1 });
    const incident = await db.incident.findFirstOrThrow({ where: { serviceId: service.id } });
    expect(incident.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toBe(1);

    // A second sweep does not raise it again.
    expect(await sweepHeartbeatMonitors(new Date(late.getTime() + 60_000))).toMatchObject({
      raised: 0,
    });
    expect(await db.incident.count({ where: { serviceId: service.id } })).toBe(1);

    expect(await recordHeartbeat(token, new Date(late.getTime() + 90_000))).toBe('recovered');
    expect((await db.incident.findUniqueOrThrow({ where: { id: incident.id } })).status).toBe(
      'RESOLVED'
    );
    expect(await recordHeartbeat(token)).toBe('ok');
  });

  it('answers an unknown token like a paused monitor, so tokens cannot be probed', async () => {
    expect(await recordHeartbeat('not-a-token')).toBe('unknown');
  });

  it('pages a HIGH-urgency heartbeat even inside a maintenance window that does not cover critical', async () => {
    const service = await createTestService('Backups');
    await db.noiseMaintenanceWindow.create({
      data: {
        name: 'Patching',
        scope: 'SERVICE',
        serviceId: service.id,
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3_600_000),
        effect: 'SUPPRESS',
      },
    });
    await db.noiseControlPolicy.create({
      data: {
        scopeKey: `service:${service.id}`,
        serviceId: service.id,
        mode: 'ON',
        definition: { schemaVersion: 1 } as Prisma.InputJsonObject,
      },
    });
    await primePrePagingSnapshot();
    const { monitor: created } = await monitor(service.id, 'HIGH');
    await sweepHeartbeatMonitors(new Date(created.createdAt.getTime() + 120_000));
    const incident = await db.incident.findFirstOrThrow({ where: { serviceId: service.id } });
    expect(incident.status).toBe('OPEN');
    expect(await pagingJobs(incident.id)).toBe(1);
  });

  it('processes all 501 monitors by due time so already-missing monitors never starve later ones', async () => {
    const service = await createTestService('Scale heartbeats');
    const baseAt = Date.now() - 3_600_000;
    const bulk = Array.from({ length: 500 }, (_, idx) => ({
      id: `hb-missing-${idx}`,
      name: `Missing ${idx}`,
      serviceId: service.id,
      tokenHash: `hash-missing-${idx}`,
      tokenPrefix: 'hm0000',
      intervalSeconds: 60,
      graceSeconds: 30,
      state: 'MISSING' as const,
      enabled: true,
      lastPingAt: new Date(baseAt + idx * 100),
      missingSince: new Date(baseAt + 90_000),
      createdAt: new Date(baseAt),
    }));
    await db.heartbeatMonitor.createMany({ data: bulk });

    const { monitor: fresh } = await createHeartbeatMonitor(
      { name: 'Monitor 501', serviceId: service.id, intervalSeconds: 30, graceSeconds: 10, urgency: 'MEDIUM' },
      actor()
    );
    const late = new Date(fresh.createdAt.getTime() + 60_000);
    const sweep = await sweepHeartbeatMonitors(late);
    expect(sweep).toMatchObject({ checked: 1, missing: 501, raised: 1 });
    const updated501 = await db.heartbeatMonitor.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(updated501.state).toBe('MISSING');
    expect(updated501.lastIncidentId).not.toBeNull();
  });

  it('checks all 501 due monitors across sweeps ordered by earliest dueAt', async () => {
    const service = await createTestService('501 due monitors');
    const baseAt = Date.now() - 120_000;
    // 500 monitors that are LATE only (interval 60s, grace 300s -> not missing yet, so sweep is fast)
    await db.heartbeatMonitor.createMany({
      data: Array.from({ length: 500 }, (_, idx) => ({
        id: `hb-late-${idx}`,
        name: `Late ${idx}`,
        serviceId: service.id,
        tokenHash: `hash-late-${idx}`,
        tokenPrefix: 'hm1111',
        intervalSeconds: 60,
        graceSeconds: 300,
        state: 'HEALTHY' as const,
        enabled: true,
        lastPingAt: new Date(baseAt + idx),
        createdAt: new Date(baseAt - 60_000),
      })),
    });
    // Monitor #501 has a newer ping, yet an EARLIER dueAt (`baseAt + 50s` vs `baseAt + 60s`) because intervalSeconds=10.
    const { monitor: earlyDue } = await createHeartbeatMonitor(
      { name: 'Early due #501', serviceId: service.id, intervalSeconds: 10, graceSeconds: 20, urgency: 'MEDIUM' },
      actor()
    );
    await db.heartbeatMonitor.update({
      where: { id: earlyDue.id },
      data: { lastPingAt: new Date(baseAt + 40_000) },
    });

    const now = new Date(baseAt + 80_000);
    // Sweep 1 hits SWEEP_LIMIT=500 and MUST include Early due #501 (`dueAt = baseAt + 50s`) FIRST ahead of the 500 (`dueAt = baseAt + 60s`).
    const firstSweep = await sweepHeartbeatMonitors(now);
    expect(firstSweep).toMatchObject({ checked: 500, raised: 1 });
    expect((await db.heartbeatMonitor.findUniqueOrThrow({ where: { id: earlyDue.id } })).state).toBe(
      'MISSING'
    );
    // Sweep 2 excludes the now-MISSING Early due #501 + any already-due MISSING, reaching remaining #501st monitor.
    const secondSweep = await sweepHeartbeatMonitors(now);
    expect(secondSweep.checked).toBeGreaterThanOrEqual(1);
    const totalHandled = await db.heartbeatMonitor.count({
      where: { serviceId: service.id, state: { in: ['LATE', 'MISSING'] } },
    });
    expect(totalHandled).toBe(501);
  });

  it('retries failed incident resolution on recovered heartbeats and closes the incident once', async () => {
    const service = await createTestService('Recovery retry');
    const { monitor: created, token } = await monitor(service.id);
    const late = new Date(created.createdAt.getTime() + 120_000);
    await sweepHeartbeatMonitors(late);
    const opened = await db.incident.findFirstOrThrow({ where: { serviceId: service.id } });
    expect(opened.status).toBe('OPEN');

    // Simulate a transient error resolving the incident during the first recovery ping.
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION fail_hb_resolve() RETURNS trigger AS $$
      BEGIN
        IF NEW.id = '${opened.id}' AND NEW.status = 'RESOLVED' THEN RAISE EXCEPTION 'resolve failure'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(
      `CREATE TRIGGER fail_hb_resolve BEFORE UPDATE ON "Incident" FOR EACH ROW EXECUTE FUNCTION fail_hb_resolve()`
    );
    try {
      await recordHeartbeat(token, new Date(late.getTime() + 30_000));
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER fail_hb_resolve ON "Incident"`);
      await db.$executeRawUnsafe(`DROP FUNCTION fail_hb_resolve()`);
    }

    // Monitor recovered to HEALTHY, while incident remained OPEN after failed resolve.
    expect((await db.incident.findUniqueOrThrow({ where: { id: opened.id } })).status).toBe('OPEN');
    expect(
      (await db.heartbeatMonitor.findUniqueOrThrow({ where: { id: created.id } })).state
    ).toBe('HEALTHY');

    // Subsequent sweep retries recovery resolution and closes the incident once.
    const retrySweep = await sweepHeartbeatMonitors(new Date(late.getTime() + 35_000));
    expect(retrySweep.resolved).toBe(1);
    expect((await db.incident.findUniqueOrThrow({ where: { id: opened.id } })).status).toBe(
      'RESOLVED'
    );
    expect(await db.incident.count({ where: { serviceId: service.id } })).toBe(1);

    // Repeating sweep and ping finds nothing left to resolve.
    expect((await sweepHeartbeatMonitors(new Date(late.getTime() + 40_000))).resolved).toBe(0);
  });
});
