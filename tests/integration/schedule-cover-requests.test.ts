import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  acceptScheduleCover,
  cancelScheduleCover,
  expireScheduleCoverRequests,
  requestScheduleCover,
} from '@/lib/schedules/cover-requests';
import { isAppError } from '@/lib/errors';
import { createTestUser, resetDatabase, testPrisma } from '../helpers/test-db';

const describeIfRealDB =
  process.env.VITEST_USE_REAL_DB === '1' || process.env.CI ? describe : describe.skip;

const now = new Date('2030-01-01T00:00:00.000Z');
const start = new Date('2030-01-02T18:00:00.000Z');
const end = new Date('2030-01-03T06:00:00.000Z');
const responder = (id: string) => ({ id, role: 'RESPONDER' });

async function scheduleWithMembers(count: number) {
  const users = await Promise.all(
    Array.from({ length: count }, (_, index) =>
      createTestUser({ name: `Responder ${index}`, role: 'RESPONDER' })
    )
  );
  const schedule = await testPrisma.onCallSchedule.create({
    data: {
      name: `Cover ${Math.random().toString(36).slice(2)}`,
      timeZone: 'UTC',
      layers: {
        create: {
          name: 'Primary',
          start: new Date('2029-12-01T00:00:00.000Z'),
          rotationLengthHours: 24,
          users: { create: users.map((user, index) => ({ userId: user.id, position: index + 1 })) },
        },
      },
    },
  });
  return { schedule, users };
}

describeIfRealDB('schedule cover requests (database)', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await testPrisma.$disconnect();
  });

  it('lets exactly one of two simultaneous acceptors win an open request', async () => {
    const { schedule, users } = await scheduleWithMembers(3);
    const [alice, bob, carol] = users;
    const request = await requestScheduleCover(
      { scheduleId: schedule.id, targetUserId: null, start, end },
      responder(alice.id),
      now
    );

    const results = await Promise.allSettled([
      acceptScheduleCover(request.id, responder(bob.id), now),
      acceptScheduleCover(request.id, responder(carol.id), now),
    ]);

    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
    expect(isAppError(rejected.reason)).toBe(true);
    expect(['RESOURCE_CONFLICT', 'SCHEDULE_OVERRIDE_CONFLICT']).toContain(rejected.reason.code);

    const overrides = await testPrisma.onCallOverride.findMany({
      where: { scheduleId: schedule.id },
    });
    expect(overrides).toHaveLength(1);
    expect(overrides[0]).toMatchObject({ replacesUserId: alice.id, start, end });

    const stored = await testPrisma.onCallCoverRequest.findUniqueOrThrow({
      where: { id: request.id },
    });
    expect(stored).toMatchObject({
      status: 'ACCEPTED',
      overrideId: overrides[0].id,
      acceptedById: overrides[0].userId,
    });
    const audits = await testPrisma.auditLog.findMany({
      where: { action: 'schedule.cover.accepted', entityId: schedule.id },
    });
    expect(audits).toHaveLength(1);
    const requesterNotices = await testPrisma.inAppNotification.findMany({
      where: { userId: alice.id, title: 'Cover accepted' },
    });
    expect(requesterNotices).toHaveLength(1);
  });

  it('only asks or notifies people whose role can take coverage', async () => {
    const { schedule, users } = await scheduleWithMembers(2);
    const [alice, bob] = users;
    const viewer = await createTestUser({ name: 'Plain user', role: 'USER' });
    await testPrisma.onCallLayerUser.create({
      data: {
        layerId: (
          await testPrisma.onCallLayer.findFirstOrThrow({ where: { scheduleId: schedule.id } })
        ).id,
        userId: viewer.id,
        position: 3,
      },
    });

    await expect(
      requestScheduleCover(
        { scheduleId: schedule.id, targetUserId: viewer.id, start, end },
        responder(alice.id),
        now
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    await requestScheduleCover(
      { scheduleId: schedule.id, targetUserId: null, start, end },
      responder(alice.id),
      now
    );
    const asked = await testPrisma.inAppNotification.findMany({
      where: { title: 'Cover requested' },
      select: { userId: true },
    });
    expect(asked.map(row => row.userId)).toEqual([bob.id]);
  });

  it('refuses accepting when the requester is already replaced for that period', async () => {
    const { schedule, users } = await scheduleWithMembers(3);
    const [alice, bob, carol] = users;
    await testPrisma.onCallOverride.create({
      data: { scheduleId: schedule.id, userId: carol.id, replacesUserId: alice.id, start, end },
    });
    const request = await requestScheduleCover(
      { scheduleId: schedule.id, targetUserId: bob.id, start, end },
      responder(alice.id),
      now
    );

    await expect(acceptScheduleCover(request.id, responder(bob.id), now)).rejects.toMatchObject({
      code: 'SCHEDULE_OVERRIDE_CONFLICT',
    });
    const stored = await testPrisma.onCallCoverRequest.findUniqueOrThrow({
      where: { id: request.id },
    });
    expect(stored.status).toBe('REQUESTED');
  });

  it('cancels, then refuses a late accept; expiry ignores closed requests', async () => {
    const { schedule, users } = await scheduleWithMembers(2);
    const [alice, bob] = users;
    const request = await requestScheduleCover(
      { scheduleId: schedule.id, targetUserId: bob.id, start, end, note: 'Flight' },
      responder(alice.id),
      now
    );
    await cancelScheduleCover(request.id, responder(alice.id), now);
    await expect(acceptScheduleCover(request.id, responder(bob.id), now)).rejects.toMatchObject({
      code: 'RESOURCE_CONFLICT',
    });
    expect(await expireScheduleCoverRequests(new Date(start.getTime() + 1000))).toBe(0);
  });

  it('expires an unanswered request once its period starts and tells the requester', async () => {
    const { schedule, users } = await scheduleWithMembers(2);
    const [alice, bob] = users;
    const request = await requestScheduleCover(
      { scheduleId: schedule.id, targetUserId: bob.id, start, end },
      responder(alice.id),
      now
    );

    expect(await expireScheduleCoverRequests(now)).toBe(0);
    expect(await expireScheduleCoverRequests(start)).toBe(1);
    expect(await expireScheduleCoverRequests(start)).toBe(0);

    const stored = await testPrisma.onCallCoverRequest.findUniqueOrThrow({
      where: { id: request.id },
    });
    expect(stored.status).toBe('EXPIRED');
    const notices = await testPrisma.inAppNotification.findMany({
      where: { userId: alice.id, title: 'Cover request expired' },
    });
    expect(notices).toHaveLength(1);
  });

  it('removes pending requests with their schedule', async () => {
    const { schedule, users } = await scheduleWithMembers(2);
    await requestScheduleCover(
      { scheduleId: schedule.id, targetUserId: users[1].id, start, end },
      responder(users[0].id),
      now
    );
    await testPrisma.onCallLayerUser.deleteMany({ where: { layer: { scheduleId: schedule.id } } });
    await testPrisma.onCallLayer.deleteMany({ where: { scheduleId: schedule.id } });
    await testPrisma.onCallSchedule.delete({ where: { id: schedule.id } });
    expect(await testPrisma.onCallCoverRequest.count()).toBe(0);
  });
});
