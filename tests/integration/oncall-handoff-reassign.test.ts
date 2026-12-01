import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/audit', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/audit')>();
  return { ...real, logAudit: vi.fn(real.logAudit) };
});

vi.mock('@/lib/oncall-shifts', () => ({ getActiveOnCallShifts: vi.fn() }));
vi.mock('@/lib/intelligence/handoff/dispatch', () => ({
  sendHandoffSummaries: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/in-app-notifications', () => ({
  createInAppNotifications: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/notification-control-plane', () => ({
  enqueueCentralNotification: vi.fn().mockResolvedValue(undefined),
}));

import {
  createTestEscalationPolicy,
  createTestIncident,
  createTestOnCallSchedule,
  createTestService,
  createTestUser,
  resetDatabase,
  testPrisma as db,
} from '../helpers/test-db';
import { getActiveOnCallShifts } from '@/lib/oncall-shifts';
import { processShiftRotations } from '@/lib/oncall-handoff';
import { logAudit } from '@/lib/audit';

describe('on-call handoff reassignment', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('moves only triggered incidents, with audit and timeline; acknowledged ones stay', async () => {
    const outgoing = await createTestUser({ name: 'Olive Outgoing', email: 'o@example.com' });
    const incoming = await createTestUser({ name: 'Ian Incoming', email: 'i@example.com' });
    const schedule = await createTestOnCallSchedule('handoff', []);
    const policy = await createTestEscalationPolicy('p', [
      { stepOrder: 0, targetType: 'SCHEDULE', targetScheduleId: schedule.id, delayMinutes: 0 },
    ] as never);
    const service = await createTestService('svc', null, { escalationPolicyId: policy.id });
    const triggered = await createTestIncident('triggered', service.id, {
      assigneeId: outgoing.id,
    });
    const acked = await createTestIncident('acked', service.id, {
      assigneeId: outgoing.id,
      status: 'ACKNOWLEDGED',
    });

    const now = new Date('2026-08-26T06:31:00Z');
    const shift = (u: typeof outgoing) =>
      ({
        id: `s-${u.id}`,
        scheduleId: schedule.id,
        userId: u.id,
        schedule: { id: schedule.id, name: schedule.name },
        user: u,
        start: now,
        end: now,
      }) as never;
    vi.mocked(getActiveOnCallShifts).mockImplementation(async t =>
      (t ?? new Date()).getTime() < now.getTime() ? [shift(outgoing)] : [shift(incoming)]
    );

    const result = await processShiftRotations(now);

    expect(result.incidentsReassigned).toBe(1);
    const [t, a] = await Promise.all([
      db.incident.findUniqueOrThrow({ where: { id: triggered.id } }),
      db.incident.findUniqueOrThrow({ where: { id: acked.id } }),
    ]);
    expect(t.assigneeId).toBe(incoming.id);
    expect(a.assigneeId).toBe(outgoing.id);

    const events = await db.incidentEvent.findMany({ where: { incidentId: triggered.id } });
    expect(events).toHaveLength(1);
    expect(events[0].message).toContain('Olive Outgoing');
    expect(events[0].message).toContain('Ian Incoming');
    expect(await db.incidentEvent.count({ where: { incidentId: acked.id } })).toBe(0);

    const audits = await db.auditLog.findMany({
      where: { action: 'incident.reassigned_on_handoff' },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0].entityId).toBe(triggered.id);

    // The digest is the only notice: no per-incident unassigned/assigned ping or war-room post.
    const { createInAppNotifications } = await import('@/lib/in-app-notifications');
    expect(
      vi.mocked(createInAppNotifications).mock.calls.map(([input]) => input.title)
    ).not.toContain('Incident Unassigned');
    const jobs = JSON.stringify(await db.backgroundJob.findMany({ select: { payload: true } }));
    expect(jobs).not.toContain('INCIDENT_ASSIGNED_TO_USER_NOTIFICATION');
    expect(jobs).not.toContain('Incident reassigned to');
  });

  it('leaves the incident with its owner, and no event, when the audit write fails', async () => {
    const outgoing = await createTestUser({ name: 'Olive Outgoing', email: 'o2@example.com' });
    const incoming = await createTestUser({ name: 'Ian Incoming', email: 'i2@example.com' });
    const schedule = await createTestOnCallSchedule('handoff-atomic', []);
    const policy = await createTestEscalationPolicy('p2', [
      { stepOrder: 0, targetType: 'SCHEDULE', targetScheduleId: schedule.id, delayMinutes: 0 },
    ] as never);
    const service = await createTestService('svc2', null, { escalationPolicyId: policy.id });
    const triggered = await createTestIncident('triggered', service.id, {
      assigneeId: outgoing.id,
    });
    const now = new Date('2026-08-26T06:31:00Z');
    const shift = (u: typeof outgoing) =>
      ({
        id: `s-${u.id}`,
        scheduleId: schedule.id,
        userId: u.id,
        schedule: { id: schedule.id, name: schedule.name },
        user: u,
        start: now,
        end: now,
      }) as never;
    vi.mocked(getActiveOnCallShifts).mockImplementation(async t =>
      (t ?? new Date()).getTime() < now.getTime() ? [shift(outgoing)] : [shift(incoming)]
    );
    vi.mocked(logAudit).mockRejectedValueOnce(new Error('audit store down'));
    await processShiftRotations(now);
    // Nothing half-done: it is still the outgoing person's, with no timeline entry or audit row.
    const after = await db.incident.findUniqueOrThrow({ where: { id: triggered.id } });
    expect(after.assigneeId).toBe(outgoing.id);
    expect(await db.incidentEvent.count({ where: { incidentId: triggered.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: 'incident.reassigned_on_handoff' } })).toBe(
      0
    );
  });
});
