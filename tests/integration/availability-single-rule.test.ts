import { beforeEach, describe, expect, it } from 'vitest';
import { getSloBurn } from '@/lib/slo/burn';
import { calculateMultiServiceAvailability } from '@/lib/sla-server';
import {
  createTestIncident,
  createTestService,
  resetDatabase,
  testPrisma as db,
} from '../helpers/test-db';

beforeEach(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) {
    throw new Error('Dedicated test DB required');
  }
  await resetDatabase();
});

const MIN = 60_000;
const now = new Date('2026-11-17T12:00:00Z');
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * MIN);

describe('burn rate and SLO uptime share one availability rule', () => {
  it('reports the same downtime for overlapping, snoozed and maintenance-covered incidents', async () => {
    const service = await createTestService('Checkout');
    await db.service.update({
      where: { id: service.id },
      data: { createdAt: minutesAgo(60 * 24 * 10) },
    });
    await db.serviceObjective.create({
      data: {
        lineageId: 'lineage-avail',
        serviceId: service.id,
        name: 'Availability',
        metricType: 'AVAILABILITY',
        target: 99.9,
        comparator: 'GREATER_THAN_OR_EQUAL',
        windowType: 'THIRTY_DAYS',
        activeFrom: minutesAgo(60 * 24 * 10),
      },
    });
    // 300-240 and 270-200 overlap (100 minutes once), the snoozed 150-120 still counts, and
    // 100-80 sits inside a 100-70 maintenance window.
    await createTestIncident('A', service.id, {
      createdAt: minutesAgo(300),
      resolvedAt: minutesAgo(240),
      status: 'RESOLVED',
    });
    await createTestIncident('B', service.id, {
      createdAt: minutesAgo(270),
      resolvedAt: minutesAgo(200),
      status: 'RESOLVED',
    });
    await createTestIncident('C', service.id, {
      createdAt: minutesAgo(150),
      resolvedAt: minutesAgo(120),
      status: 'SNOOZED',
    });
    await createTestIncident('D', service.id, {
      createdAt: minutesAgo(100),
      resolvedAt: minutesAgo(80),
      status: 'RESOLVED',
    });
    const window = await db.maintenanceWindow.create({
      data: { title: 'Planned', startsAt: minutesAgo(100), endsAt: minutesAgo(70) },
    });
    await db.maintenanceWindowService.create({
      data: {
        windowId: window.id,
        serviceId: service.id,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
      },
    });

    const slowStart = minutesAgo(360);
    const uptime = await calculateMultiServiceAvailability([service.id], slowStart, now);
    const burn = await getSloBurn(service.id, now);

    // 300-200 (100) + 150-120 (30) = 130 minutes; D is maintenance.
    expect(uptime[service.id].downtimeMs / MIN).toBeCloseTo(130, 6);
    expect(burn!.downtimeMinutes.slow).toBeCloseTo(130, 1);
  });
});
