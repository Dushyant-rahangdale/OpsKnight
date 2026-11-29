import { describe, expect, it } from 'vitest';
import { computeUptime, downtimeMinutesBetween } from '@/lib/uptime';
import { mergedDowntimeMinutes } from '@/lib/slo/burn';
import { outageMs, weightedDowntime } from '@/lib/business-services/slo';
import {
  availabilityFromDowntime,
  clipDowntime,
  recordedDowntime,
  type PublicHistoryIncident,
  type PublicHistoryMaintenance,
} from '@/lib/status-pages/availability-engine';
import { buildPublicBusinessServices } from '@/lib/status-pages/business-services';
import type { PublicStatusService } from '@/lib/status-pages/public-contract';

const HOUR = 3_600_000;
const start = new Date('2026-03-01T00:00:00.000Z');
const end = new Date('2026-03-02T00:00:00.000Z'); // 24h
const at = (hours: number) => new Date(start.getTime() + hours * HOUR);

function incident(from: number, to: number | null, status = 'RESOLVED'): PublicHistoryIncident {
  return {
    serviceId: 's1',
    createdAt: at(from),
    resolvedAt: to === null ? null : at(to),
    updatedAt: null,
    urgency: 'HIGH',
    status: to === null ? 'OPEN' : status,
  };
}
const maintenanceWindow = (from: number, to: number): PublicHistoryMaintenance => ({
  startDate: at(from),
  endDate: at(to),
  affectedServiceIds: ['s1'],
});

/** The same data seen by every consumer: status-page bar uptime, SLO uptime, burn input, business budget. */
function allFigures(
  incidents: PublicHistoryIncident[],
  maintenance: PublicHistoryMaintenance[],
  from = start,
  to = end
) {
  const statusPage = availabilityFromDowntime(
    clipDowntime(
      recordedDowntime({ serviceId: 's1', incidents, maintenance, start, end }),
      from,
      to
    ),
    from,
    to
  );
  const windows = maintenance.map(m => ({ start: m.startDate, end: m.endDate! }));
  const slo = computeUptime({
    periodStart: from,
    periodEnd: to,
    incidents,
    maintenanceWindows: windows,
  });
  const burnMinutes = downtimeMinutesBetween({
    windowStart: from.getTime(),
    windowEnd: to.getTime(),
    incidents,
    maintenanceWindows: windows,
  });
  const business = weightedDowntime(
    incidents.map(i => ({
      start: i.createdAt.getTime(),
      end: (i.resolvedAt ?? to).getTime(),
      weight: 1,
    })),
    windows.map(w => ({ start: w.start.getTime(), end: w.end.getTime() })),
    { from: from.getTime(), to: to.getTime() }
  );
  return { statusPage, slo, burnMinutes, business };
}

describe('one availability rule across status page, SLO, burn rate and business service', () => {
  it('does not double count overlapping incidents on the same component', () => {
    const { statusPage, slo, burnMinutes, business } = allFigures(
      [incident(2, 6), incident(4, 8), incident(5, 6)],
      []
    );
    // 2h-8h is one 6h outage, not 4 + 4 + 1 hours.
    expect(statusPage.downtimeMs).toBe(6 * HOUR);
    expect(statusPage.percentage).toBeCloseTo(75, 6);
    expect(slo.uptimePercent).toBeCloseTo(75, 6);
    expect(burnMinutes).toBe(360);
    expect(business.downtimeMs).toBe(6 * HOUR);
  });

  it('gives the same figure everywhere, with maintenance and an open incident', () => {
    const incidents = [incident(1, 5), incident(3, 7), incident(20, null)];
    const maintenance = [maintenanceWindow(4, 6)];
    const { statusPage, slo, burnMinutes, business } = allFigures(incidents, maintenance);
    // Outage 1h-7h minus maintenance 4h-6h = 4h, plus 20h-24h open = 4h: 8h down.
    expect(slo.downtimeMs).toBe(8 * HOUR);
    expect(statusPage.downtimeMs).toBe(slo.downtimeMs);
    expect(burnMinutes * 60_000).toBe(slo.downtimeMs);
    expect(business.downtimeMs).toBe(slo.downtimeMs);
    expect(statusPage.percentage).toBeCloseTo(slo.uptimePercent, 9);
    expect(1 - business.downtimeMs / business.windowMs).toBeCloseTo(slo.uptimePercent / 100, 9);
  });

  it('does not count an incident inside maintenance as downtime on the status page', () => {
    // The bar ranks the incident above the maintenance; the uptime figure does not.
    const { statusPage } = allFigures([incident(2, 4)], [maintenanceWindow(1, 5)]);
    expect(statusPage.downtimeMs).toBe(0);
    expect(statusPage.percentage).toBe(100);
  });

  it('keeps a snoozed or suppressed incident an outage until it is resolved', () => {
    const snoozed = { ...incident(2, null), status: 'SNOOZED' };
    const { statusPage, slo } = allFigures([snoozed], []);
    expect(statusPage.downtimeMs).toBe(22 * HOUR);
    expect(slo.downtimeMs).toBe(22 * HOUR);
  });

  it('clips window edges the same way for every consumer', () => {
    // Incident 20h-30h of a 24h day starts before and ends after the day and the narrower window.
    const incidents = [{ ...incident(-5, 3) }, incident(20, 30)];
    const from = at(1);
    const to = at(22);
    const { statusPage, slo, burnMinutes, business } = allFigures(incidents, [], from, to);
    // 1h-3h and 20h-22h inside the window.
    expect(statusPage.downtimeMs).toBe(4 * HOUR);
    expect(slo.downtimeMs).toBe(4 * HOUR);
    expect(burnMinutes).toBe(240);
    expect(business.downtimeMs).toBe(4 * HOUR);
    expect(statusPage.percentage).toBeCloseTo((17 / 21) * 100, 9);
    expect(business.windowMs).toBe(21 * HOUR);
  });

  it('shares one interval union between the burn helper and the business impact helper', () => {
    const spans = [
      { start: at(0).getTime(), end: at(3).getTime() },
      { start: at(2).getTime(), end: at(4).getTime() },
    ];
    expect(mergedDowntimeMinutes(spans, start.getTime(), end.getTime())).toBe(240);
    expect(outageMs(spans, { from: start.getTime(), to: end.getTime() })).toBe(4 * HOUR);
  });

  it('merges business service uptime from members without double counting overlaps', () => {
    const member = (id: string): PublicStatusService => ({
      id,
      name: id,
      status: 'OPERATIONAL',
      activeIncidentCount: 0,
      uptime: {
        days30: { percentage: 90, incidentCount: 1, measuredDays: 1, complete: true },
        days90: { percentage: 90, incidentCount: 1, measuredDays: 1, complete: true },
      },
      history: {
        rangeStart: start.toISOString(),
        rangeEnd: end.toISOString(),
        coverage: 'COMPLETE',
        segments: [],
      },
    });
    const a = recordedDowntime({
      serviceId: 's1',
      incidents: [incident(2, 6)],
      maintenance: [],
      start,
      end,
    });
    const b = recordedDowntime({
      serviceId: 's1',
      incidents: [incident(4, 8)],
      maintenance: [],
      start,
      end,
    });
    const [group] = buildPublicBusinessServices(
      [{ id: 'bs', name: 'BS', memberServiceIds: ['a', 'b'] }],
      [member('a'), member('b')],
      new Map([
        ['a', a],
        ['b', b],
      ])
    );
    // 2h-8h is down once: 18/24.
    expect(group.uptime?.days30.percentage).toBeCloseTo(75, 6);
  });
});
