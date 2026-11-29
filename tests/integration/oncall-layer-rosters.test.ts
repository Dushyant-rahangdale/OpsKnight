import { afterAll, beforeEach, expect, it } from 'vitest';
import { testPrisma as db, resetDatabase } from '../helpers/test-db';
import { createScheduleLayer, updateScheduleLayer } from '@/lib/schedules/layer-commands';
import { addScheduleLayerUser, removeScheduleLayerUser } from '@/lib/schedules/mutations';
import { getWindowOnCallShifts } from '@/lib/oncall-shifts';
import { resolveEscalationTarget } from '@/lib/escalation/target-resolution';

const DAY = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  await resetDatabase();
}, 30_000);
afterAll(async () => {
  await db.$disconnect();
});

async function setup() {
  const users = await Promise.all(
    ['A', 'B', 'C', 'D'].map(name =>
      db.user.create({
        data: {
          name,
          email: `${name.toLowerCase()}@rosters.test`,
          role: 'RESPONDER',
          status: 'ACTIVE',
        },
      })
    )
  );
  const schedule = await db.onCallSchedule.create({ data: { name: 'Primary', timeZone: 'UTC' } });
  // Day 2 of a daily rotation is in progress right now, so C is on call.
  const start = new Date(Date.now() - 2.4 * DAY);
  const layer = await db.$transaction(tx =>
    createScheduleLayer(
      tx,
      schedule.id,
      {
        name: 'Daily',
        start,
        end: null,
        rotationLengthHours: 24,
        shiftLengthHours: null,
        restrictions: null,
      },
      users.map(user => user.id)
    )
  );
  const name = new Map(users.map(user => [user.id, user.name]));
  const rota = async () => {
    const shifts = await getWindowOnCallShifts(
      start,
      new Date(start.getTime() + 8 * DAY),
      schedule.id
    );
    return Array.from({ length: 8 }, (_, day) => {
      const noon = new Date(start.getTime() + (day + 0.5) * DAY);
      const shift = shifts.find(item => item.start <= noon && noon < item.end);
      return shift ? name.get(shift.userId) : '-';
    });
  };
  return { users, schedule, layer, start, rota };
}

it('removing a responder leaves past and current shifts alone and starts at the next handoff', async () => {
  const { users, layer, rota } = await setup();
  expect(await rota()).toEqual(['A', 'B', 'C', 'D', 'A', 'B', 'C', 'D']);

  await removeScheduleLayerUser(layer.id, users[0].id);

  expect(await rota()).toEqual(['A', 'B', 'C', 'D', 'B', 'C', 'D', 'B']);
  expect(await db.onCallLayerRoster.count({ where: { layerId: layer.id } })).toBe(2);
});

it('"now" hands the rest of the current shift to the next person, and paging follows', async () => {
  const { users, schedule, layer, rota } = await setup();
  await removeScheduleLayerUser(layer.id, users[2].id, undefined, 'now');

  expect(await resolveEscalationTarget('SCHEDULE', schedule.id)).toEqual([users[3].id]);
  expect((await rota()).slice(3, 6)).toEqual(['A', 'B', 'D']);
});

it('a deactivated responder is covered by the next person without moving anyone else', async () => {
  const { users, rota } = await setup();
  await db.user.update({ where: { id: users[1].id }, data: { status: 'DISABLED' } });
  expect(await rota()).toEqual(['A', 'C', 'C', 'D', 'A', 'C', 'C', 'D']);
});

it('adding back before the handoff cancels the pending change', async () => {
  const { users, layer, rota } = await setup();
  await removeScheduleLayerUser(layer.id, users[0].id);
  await addScheduleLayerUser(layer.id, users[0].id);
  // A rejoins at the end of the order, so the order is B, C, D, A from the next handoff.
  expect(await rota()).toEqual(['A', 'B', 'C', 'D', 'A', 'B', 'C', 'D']);
  expect(await db.onCallLayerRoster.count({ where: { layerId: layer.id } })).toBe(2);
});

it('changing the rotation length starts the history over from the layer start', async () => {
  const { schedule, layer, start } = await setup();
  await db.$transaction(tx =>
    updateScheduleLayer(tx, schedule.id, layer.id, {
      name: 'Daily',
      start,
      end: null,
      rotationLengthHours: 48,
      shiftLengthHours: null,
      restrictions: null,
    })
  );
  const rosters = await db.onCallLayerRoster.findMany({ where: { layerId: layer.id } });
  expect(rosters).toHaveLength(1);
  expect(rosters[0]).toMatchObject({ effectiveFrom: start, baseIndex: 0, startPosition: 0 });
});
