import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AppError } from '@/lib/errors';
import { processShiftRotations, processUpcomingShiftReminders } from '@/lib/oncall-handoff';
import type { DynamicOnCallShift } from '@/lib/oncall-shifts';

// Mock prisma
vi.mock('@/lib/prisma', () => {
  const client: Record<string, unknown> = {
    escalationPolicy: {
      findMany: vi.fn(),
    },
    incident: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    incidentEvent: {
      create: vi.fn(),
    },
    inAppNotification: {
      findFirst: vi.fn(),
      createMany: vi.fn(),
    },
    backgroundJob: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
  client.$transaction = vi.fn(async (work: (tx: unknown) => unknown) => work(client));
  return { default: client };
});

vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }));

const handoff = vi.hoisted(() => ({
  assignIncidentDomainCommand: vi.fn(),
  txIncidentFindUnique: vi.fn(),
  enqueueCentralNotification: vi.fn(),
}));
vi.mock('@/lib/incidents/assignment', () => ({
  assignIncidentDomainCommand: handoff.assignIncidentDomainCommand,
}));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: (fn: (tx: unknown) => unknown) =>
    fn({ incident: { findUnique: handoff.txIncidentFindUnique } }),
}));
vi.mock('@/lib/notification-control-plane', () => ({
  enqueueCentralNotification: handoff.enqueueCentralNotification,
}));
vi.mock('@/lib/email', () => ({
  generateShiftReminderEmailHTML: vi.fn().mockResolvedValue('<p>reminder</p>'),
  generateShiftHandoffEmailHTML: vi.fn().mockResolvedValue('<p>handoff</p>'),
}));
vi.mock('@/lib/env-validation', () => ({ getBaseUrl: () => 'https://ops.example' }));
vi.mock('@/lib/intelligence/handoff/dispatch', () => ({ sendHandoffSummaries: vi.fn() }));

// Mock oncall-shifts
vi.mock('@/lib/oncall-shifts', () => ({
  getActiveOnCallShifts: vi.fn(),
}));

vi.mock('@/lib/audit', () => ({ logAudit: vi.fn().mockResolvedValue(undefined) }));

// Mock logger
vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock in-app-notifications
vi.mock('@/lib/in-app-notifications', () => ({
  createInAppNotifications: vi.fn().mockResolvedValue([]),
}));

describe('oncall-handoff', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { default: prisma } = await import('@/lib/prisma');
    vi.mocked(prisma.incident.updateMany).mockResolvedValue({ count: 1 });
    handoff.txIncidentFindUnique.mockResolvedValue({ status: 'OPEN' });
    handoff.assignIncidentDomainCommand.mockResolvedValue({ changed: true });
    // The reassignment, its timeline entry and its audit row run in one transaction on the same client.
    vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: unknown) => unknown) =>
      run(prisma)) as never);
  });

  describe('processUpcomingShiftReminders', () => {
    it('is not suppressed by an unrelated recent SCHEDULE notification for the same schedule', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');
      const { createInAppNotifications } = await import('@/lib/in-app-notifications');
      const now = new Date('2026-08-26T06:00:00Z');
      const start = new Date(now.getTime() + 30 * 60 * 1000);

      // Nobody is on call now; user-b starts in 30 minutes.
      vi.mocked(getActiveOnCallShifts).mockImplementation(async (time: Date = new Date()) =>
        time.getTime() > now.getTime()
          ? [
              {
                id: 'shift-2',
                scheduleId: 'sched-1',
                userId: 'user-b',
                schedule: { id: 'sched-1', name: 'Devops Schedule' },
                user: { id: 'user-b', name: 'User B', email: null },
                start,
                end: new Date(start.getTime() + 60 * 60 * 1000),
              } as unknown as DynamicOnCallShift,
            ]
          : []
      );
      // The only stored notification is an override notice, not a shift reminder.
      const stored = { title: 'Schedule override added' };
      vi.mocked(prisma.inAppNotification.findFirst).mockImplementation((async (args: {
        where: { title?: string };
      }) =>
        args.where.title === undefined || args.where.title === stored.title
          ? stored
          : null) as never);

      const sent = await processUpcomingShiftReminders(now, 60);

      expect(sent).toBe(1);
      expect(createInAppNotifications).toHaveBeenCalledWith(
        expect.objectContaining({ userIds: ['user-b'], title: 'Upcoming On-Call Shift' })
      );
    });
  });

  describe('processShiftRotations', () => {
    it('reassigns active incidents when shift rotates and incident is assigned to outgoing user', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');

      const now = new Date('2026-08-26T06:31:00Z');

      // Past shift (5m ago) was User A, current shift is User B
      vi.mocked(getActiveOnCallShifts).mockImplementation(async (time: Date = new Date()) => {
        if (time.getTime() < now.getTime()) {
          return [
            {
              id: 'shift-1',
              scheduleId: 'sched-1',
              userId: 'user-a',
              schedule: { id: 'sched-1', name: 'Devops Schedule' },
              user: { id: 'user-a', name: 'User A' },
              start: new Date(now.getTime() - 60 * 60 * 1000),
              end: now,
            } as unknown as DynamicOnCallShift,
          ];
        }
        return [
          {
            id: 'shift-2',
            scheduleId: 'sched-1',
            userId: 'user-b',
            schedule: { id: 'sched-1', name: 'Devops Schedule' },
            user: { id: 'user-b', name: 'User B' },
            start: now,
            end: new Date(now.getTime() + 60 * 60 * 1000),
          } as unknown as DynamicOnCallShift,
        ];
      });

      vi.mocked(prisma.escalationPolicy.findMany).mockResolvedValue([
        { id: 'ep-1', services: [{ id: 'svc-1' }] },
      ] as unknown as Awaited<ReturnType<typeof prisma.escalationPolicy.findMany>>);

      vi.mocked(prisma.incident.findMany).mockResolvedValue([
        { id: 'inc-1', title: 'Open issue', status: 'OPEN', assigneeId: 'user-a' },
      ] as unknown as Awaited<ReturnType<typeof prisma.incident.findMany>>);

      const result = await processShiftRotations(now);

      expect(result.rotationsProcessed).toBe(1);
      expect(result.incidentsReassigned).toBe(1);
      expect(prisma.incident.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { serviceId: { in: ['svc-1'] }, status: 'OPEN', assigneeId: { in: ['user-a'] } },
          take: 200,
        })
      );
      // Through the canonical command, with the read assignee as the compare-and-set.
      expect(handoff.assignIncidentDomainCommand).toHaveBeenCalledWith(
        {
          incidentId: 'inc-1',
          assigneeId: 'user-b',
          expectedAssigneeId: 'user-a',
          actor: { name: 'Shift rotation ("Devops Schedule")' },
          notify: false,
        },
        expect.anything()
      );
      expect(prisma.incident.updateMany).not.toHaveBeenCalled();
      expect(prisma.incidentEvent.create).not.toHaveBeenCalled();
      const { logAudit } = await import('@/lib/audit');
      expect(logAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'incident.reassigned_on_handoff',
          entityId: 'inc-1',
          oldValue: { assigneeId: 'user-a' },
          newValue: { assigneeId: 'user-b' },
        }),
        expect.anything()
      );
    });

    it('drains more than one batch in a run, paging by keyset past the handed-off rows', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');
      const now = new Date('2026-08-26T06:31:00Z');
      vi.mocked(getActiveOnCallShifts).mockImplementation(async (time: Date = new Date()) => [
        {
          id: time < now ? 'shift-1' : 'shift-2',
          scheduleId: 'sched-1',
          userId: time < now ? 'user-a' : 'user-b',
          schedule: { id: 'sched-1', name: 'Devops Schedule' },
          user: { id: time < now ? 'user-a' : 'user-b', name: 'User' },
          start: now,
          end: now,
        } as unknown as DynamicOnCallShift,
      ]);
      vi.mocked(prisma.escalationPolicy.findMany).mockResolvedValue([
        { id: 'ep-1', services: [{ id: 'svc-1' }] },
      ] as unknown as Awaited<ReturnType<typeof prisma.escalationPolicy.findMany>>);
      const row = (i: number) => ({
        id: `inc-${String(i).padStart(3, '0')}`,
        title: 'Open',
        status: 'OPEN',
        assigneeId: 'user-a',
        createdAt: new Date(now.getTime() - 1_000_000 + i),
      });
      vi.mocked(prisma.incident.findMany)
        .mockResolvedValueOnce(
          Array.from({ length: 200 }, (_, i) => row(i)) as unknown as Awaited<
            ReturnType<typeof prisma.incident.findMany>
          >
        )
        .mockResolvedValueOnce([row(200), row(201)] as unknown as Awaited<
          ReturnType<typeof prisma.incident.findMany>
        >);

      const result = await processShiftRotations(now);

      expect(result.incidentsReassigned).toBe(202);
      const calls = vi.mocked(prisma.incident.findMany).mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[1][0]?.where).toMatchObject({
        OR: [
          { createdAt: { gt: row(199).createdAt } },
          { createdAt: row(199).createdAt, id: { gt: 'inc-199' } },
        ],
      });
    });

    it('records a rotation that runs out of time and finishes it on a later tick at its own instant', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');
      const rotationAt = new Date('2026-08-26T06:31:00Z');
      vi.mocked(getActiveOnCallShifts).mockImplementation(async (time: Date = new Date()) => [
        {
          id: 'shift',
          scheduleId: 'sched-1',
          userId: time < rotationAt ? 'user-a' : 'user-b',
          schedule: { id: 'sched-1', name: 'Devops Schedule' },
          user: { id: time < rotationAt ? 'user-a' : 'user-b', name: 'User' },
          start: rotationAt,
          end: rotationAt,
        } as unknown as DynamicOnCallShift,
      ]);
      vi.mocked(prisma.escalationPolicy.findMany).mockResolvedValue([
        { id: 'ep-1', services: [{ id: 'svc-1' }] },
      ] as unknown as Awaited<ReturnType<typeof prisma.escalationPolicy.findMany>>);
      const full = Array.from({ length: 200 }, (_, i) => ({
        id: `inc-${i}`,
        title: 'Open',
        status: 'OPEN',
        assigneeId: 'user-a',
        createdAt: rotationAt,
      }));
      vi.mocked(prisma.incident.findMany).mockResolvedValueOnce(
        full as unknown as Awaited<ReturnType<typeof prisma.incident.findMany>>
      );
      // The first batch exhausts the 20 s budget.
      const clock = vi.spyOn(Date, 'now');
      clock.mockReturnValueOnce(0).mockReturnValue(30_000);

      await processShiftRotations(rotationAt);
      clock.mockRestore();

      const id = `oncall-handoff-continuation:sched-1:${rotationAt.getTime()}`;
      expect(prisma.backgroundJob.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id },
          create: expect.objectContaining({ status: 'COMPLETED' }),
        })
      );

      // Much later (past the lookback): the recorded rotation is replayed at its own instant.
      vi.mocked(prisma.backgroundJob.findMany).mockResolvedValueOnce([
        { payload: { scheduleId: 'sched-1', at: rotationAt.toISOString() } },
      ] as never);
      vi.mocked(prisma.incident.findMany)
        .mockResolvedValueOnce([{ ...full[0], id: 'inc-left' }] as unknown as Awaited<
          ReturnType<typeof prisma.incident.findMany>
        >)
        .mockResolvedValue([]);
      const later = await processShiftRotations(new Date(rotationAt.getTime() + 3_600_000));
      expect(prisma.backgroundJob.deleteMany).toHaveBeenCalledWith({ where: { id } });
      expect(handoff.assignIncidentDomainCommand).toHaveBeenCalledWith(
        expect.objectContaining({ incidentId: 'inc-left', assigneeId: 'user-b' }),
        expect.anything()
      );
      expect(later.incidentsReassigned).toBe(1);
    });

    it('does NOT create duplicate reassignment or timeline events if incident is already assigned to incoming responder', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');

      const now = new Date('2026-08-26T06:33:00Z');

      // Cron running 2 minutes later: shift rotation lookback still sees transition, but incident is already User B
      vi.mocked(getActiveOnCallShifts).mockImplementation(async (time: Date = new Date()) => {
        if (time.getTime() < now.getTime()) {
          return [
            {
              id: 'shift-1',
              scheduleId: 'sched-1',
              userId: 'user-a',
              schedule: { id: 'sched-1', name: 'Devops Schedule' },
              user: { id: 'user-a', name: 'User A' },
              start: new Date(now.getTime() - 60 * 60 * 1000),
              end: new Date(now.getTime() - 2 * 60 * 1000),
            } as unknown as DynamicOnCallShift,
          ];
        }
        return [
          {
            id: 'shift-2',
            scheduleId: 'sched-1',
            userId: 'user-b',
            schedule: { id: 'sched-1', name: 'Devops Schedule' },
            user: { id: 'user-b', name: 'User B' },
            start: new Date(now.getTime() - 2 * 60 * 1000),
            end: new Date(now.getTime() + 60 * 60 * 1000),
          } as unknown as DynamicOnCallShift,
        ];
      });

      vi.mocked(prisma.escalationPolicy.findMany).mockResolvedValue([
        { id: 'ep-1', services: [{ id: 'svc-1' }] },
      ] as unknown as Awaited<ReturnType<typeof prisma.escalationPolicy.findMany>>);

      // Incident is already assigned to user-b, so the outgoing-assignee query finds nothing.
      vi.mocked(prisma.incident.findMany).mockResolvedValue([]);

      const result = await processShiftRotations(now);

      expect(result.rotationsProcessed).toBe(1);
      expect(result.incidentsReassigned).toBe(0);
      expect(handoff.assignIncidentDomainCommand).not.toHaveBeenCalled();
    });

    it('keeps additive responders stable and only hands off incidents owned by an outgoing responder', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');
      const now = new Date('2026-08-26T06:31:00Z');
      const shift = (userId: string): DynamicOnCallShift => ({
        id: `shift-${userId}`,
        scheduleId: 'sched-1',
        userId,
        schedule: { id: 'sched-1', name: 'Devops Schedule' },
        user: { id: userId, name: userId },
        start: new Date(now.getTime() - 60 * 60 * 1000),
        end: new Date(now.getTime() + 60 * 60 * 1000),
      });

      vi.mocked(getActiveOnCallShifts).mockImplementation(async time =>
        (time ?? new Date()).getTime() < now.getTime()
          ? [shift('outgoing-primary'), shift('additive')]
          : [shift('incoming-primary'), shift('additive')]
      );
      vi.mocked(prisma.escalationPolicy.findMany).mockResolvedValue([
        { id: 'ep-1', services: [{ id: 'svc-1' }] },
      ] as unknown as Awaited<ReturnType<typeof prisma.escalationPolicy.findMany>>);
      vi.mocked(prisma.incident.findMany).mockResolvedValue([
        { id: 'inc-outgoing', title: 'Move me', status: 'OPEN', assigneeId: 'outgoing-primary' },
      ] as unknown as Awaited<ReturnType<typeof prisma.incident.findMany>>);

      const result = await processShiftRotations(now);

      expect(result.rotationsProcessed).toBe(1);
      expect(result.incidentsReassigned).toBe(1);
      // Only the responder who left is in the query; the additive one keeps their incidents.
      expect(prisma.incident.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ assigneeId: { in: ['outgoing-primary'] } }),
        })
      );
      expect(handoff.assignIncidentDomainCommand).toHaveBeenCalledTimes(1);
      expect(handoff.assignIncidentDomainCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          incidentId: 'inc-outgoing',
          assigneeId: 'incoming-primary',
          expectedAssigneeId: 'outgoing-primary',
        }),
        expect.anything()
      );
    });

    it('skips an incident acknowledged or reassigned between the read and the write', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');
      const now = new Date('2026-08-26T06:31:00Z');
      const shift = (userId: string): DynamicOnCallShift => ({
        id: `shift-${userId}`,
        scheduleId: 'sched-1',
        userId,
        schedule: { id: 'sched-1', name: 'Devops Schedule' },
        user: { id: userId, name: userId },
        start: now,
        end: now,
      });
      vi.mocked(getActiveOnCallShifts).mockImplementation(async time =>
        (time ?? new Date()).getTime() < now.getTime() ? [shift('user-a')] : [shift('user-b')]
      );
      vi.mocked(prisma.escalationPolicy.findMany).mockResolvedValue([
        { id: 'ep-1', services: [{ id: 'svc-1' }] },
      ] as unknown as Awaited<ReturnType<typeof prisma.escalationPolicy.findMany>>);
      vi.mocked(prisma.incident.findMany).mockResolvedValue([
        { id: 'inc-1', title: 'Raced', status: 'OPEN', assigneeId: 'user-a' },
      ] as unknown as Awaited<ReturnType<typeof prisma.incident.findMany>>);
      handoff.assignIncidentDomainCommand.mockRejectedValueOnce(
        new AppError({ code: 'INCIDENT_STATE_CONFLICT' })
      );

      const raced = await processShiftRotations(now);
      expect(raced.incidentsReassigned).toBe(0);

      // Acknowledged since the read: never reaches the command.
      handoff.txIncidentFindUnique.mockResolvedValueOnce({ status: 'ACKNOWLEDGED' });
      handoff.assignIncidentDomainCommand.mockClear();
      const acked = await processShiftRotations(now);
      expect(acked.incidentsReassigned).toBe(0);
      expect(handoff.assignIncidentDomainCommand).not.toHaveBeenCalled();
    });

    it('keeps the digest email, but not for someone who turned email notifications off', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');
      const { createInAppNotifications } = await import('@/lib/in-app-notifications');
      const now = new Date('2026-08-26T06:31:00Z');
      const shift = (userId: string, emailNotificationsEnabled: boolean): DynamicOnCallShift => ({
        id: `shift-${userId}`,
        scheduleId: 'sched-1',
        userId,
        schedule: { id: 'sched-1', name: 'Devops Schedule' },
        user: {
          id: userId,
          name: userId,
          email: `${userId}@example.com`,
          emailNotificationsEnabled,
        },
        start: now,
        end: now,
      });
      vi.mocked(prisma.escalationPolicy.findMany).mockResolvedValue([
        { id: 'ep-1', services: [{ id: 'svc-1' }] },
      ] as unknown as Awaited<ReturnType<typeof prisma.escalationPolicy.findMany>>);
      vi.mocked(prisma.incident.findMany).mockResolvedValue([
        { id: 'inc-1', title: 'Moved', status: 'OPEN', assigneeId: 'user-a' },
      ] as unknown as Awaited<ReturnType<typeof prisma.incident.findMany>>);

      for (const enabled of [true, false]) {
        handoff.enqueueCentralNotification.mockClear();
        vi.mocked(createInAppNotifications).mockClear();
        vi.mocked(getActiveOnCallShifts).mockImplementation(async time =>
          (time ?? new Date()).getTime() < now.getTime()
            ? [shift('user-a', true)]
            : [shift('user-b', enabled)]
        );
        await processShiftRotations(now);
        expect(createInAppNotifications).toHaveBeenCalledWith(
          expect.objectContaining({ userIds: ['user-b'], title: 'Shift Handoff: Active Incidents' })
        );
        expect(handoff.enqueueCentralNotification).toHaveBeenCalledTimes(enabled ? 1 : 0);
      }
    });

    it('hands each incident to its own layer successor, audits it and tells the outgoing responder', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');
      const { createInAppNotifications } = await import('@/lib/in-app-notifications');
      const { logAudit } = await import('@/lib/audit');
      const now = new Date('2026-08-26T06:31:00Z');
      const shift = (userId: string, layerId: string): DynamicOnCallShift => ({
        id: `shift-${userId}`,
        scheduleId: 'sched-1',
        layerId,
        userId,
        schedule: { id: 'sched-1', name: 'Devops Schedule' },
        user: { id: userId, name: userId },
        start: now,
        end: now,
      });
      vi.mocked(getActiveOnCallShifts).mockImplementation(async time =>
        (time ?? new Date()).getTime() < now.getTime()
          ? [shift('old-secondary', 'secondary'), shift('old-primary', 'primary')]
          : [shift('a-new-primary', 'primary'), shift('z-new-secondary', 'secondary')]
      );
      vi.mocked(prisma.escalationPolicy.findMany).mockResolvedValue([
        { id: 'ep-1', services: [{ id: 'svc-1' }] },
      ] as unknown as Awaited<ReturnType<typeof prisma.escalationPolicy.findMany>>);
      vi.mocked(prisma.incident.findMany).mockResolvedValue([
        { id: 'inc-2', title: 'Secondary', status: 'OPEN', assigneeId: 'old-secondary' },
      ] as unknown as Awaited<ReturnType<typeof prisma.incident.findMany>>);

      await processShiftRotations(now);

      expect(handoff.assignIncidentDomainCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          incidentId: 'inc-2',
          assigneeId: 'z-new-secondary',
          expectedAssigneeId: 'old-secondary',
        }),
        expect.anything()
      );
      expect(logAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'incident.reassigned_on_handoff',
          entityId: 'inc-2',
          details: expect.objectContaining({
            scheduleId: 'sched-1',
            fromUserId: 'old-secondary',
            toUserId: 'z-new-secondary',
          }),
        }),
        expect.anything()
      );
      expect(createInAppNotifications).toHaveBeenCalledWith(
        expect.objectContaining({
          userIds: ['old-secondary'],
          title: 'Shift Handoff: Incidents handed over',
        })
      );
      expect(createInAppNotifications).toHaveBeenCalledWith(
        expect.objectContaining({
          userIds: ['z-new-secondary'],
          title: 'Shift Handoff: Active Incidents',
          message: expect.stringContaining('1 active incident(s)'),
        })
      );
    });

    it('sends separate handoff digests to each incoming responder receiving incidents across layers', async () => {
      const { default: prisma } = await import('@/lib/prisma');
      const { getActiveOnCallShifts } = await import('@/lib/oncall-shifts');
      const { createInAppNotifications } = await import('@/lib/in-app-notifications');
      const now = new Date('2026-08-26T06:31:00Z');
      const shift = (userId: string, layerId: string): DynamicOnCallShift => ({
        id: `shift-${userId}`,
        scheduleId: 'sched-1',
        layerId,
        userId,
        schedule: { id: 'sched-1', name: 'Devops Schedule' },
        user: { id: userId, name: userId, email: `${userId}@example.com` },
        start: now,
        end: now,
      });
      vi.mocked(getActiveOnCallShifts).mockImplementation(async time =>
        (time ?? new Date()).getTime() < now.getTime()
          ? [shift('old-primary', 'primary'), shift('old-secondary', 'secondary')]
          : [shift('a-new-primary', 'primary'), shift('z-new-secondary', 'secondary')]
      );
      vi.mocked(prisma.escalationPolicy.findMany).mockResolvedValue([
        { id: 'ep-1', services: [{ id: 'svc-1' }] },
      ] as unknown as Awaited<ReturnType<typeof prisma.escalationPolicy.findMany>>);
      vi.mocked(prisma.incident.findMany).mockResolvedValue([
        { id: 'inc-1', title: 'Primary Outage', status: 'OPEN', assigneeId: 'old-primary' },
        { id: 'inc-2', title: 'Secondary Alert', status: 'OPEN', assigneeId: 'old-secondary' },
      ] as unknown as Awaited<ReturnType<typeof prisma.incident.findMany>>);
      vi.mocked(prisma.incident.updateMany).mockResolvedValue({ count: 1 });

      await processShiftRotations(now);

      expect(createInAppNotifications).toHaveBeenCalledWith(
        expect.objectContaining({
          userIds: ['a-new-primary'],
          title: 'Shift Handoff: Active Incidents',
          message: expect.stringContaining('1 active incident(s)'),
        })
      );
      expect(createInAppNotifications).toHaveBeenCalledWith(
        expect.objectContaining({
          userIds: ['z-new-secondary'],
          title: 'Shift Handoff: Active Incidents',
          message: expect.stringContaining('1 active incident(s)'),
        })
      );
    });
  });
});
