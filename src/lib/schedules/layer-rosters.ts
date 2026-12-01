import type { Prisma } from '@prisma/client';
import {
  normalizedLayerRosters,
  rotationSlotAt,
  scheduledMemberAt,
  type LayerInput,
  type LayerRosterInput,
} from '@/lib/oncall';

/** When a membership change takes effect. `now` is for urgent changes such as an absence. */
export type RosterChangeTiming = 'next-handoff' | 'now';

/**
 * Where the new order starts so the person who was due next under the old order keeps that turn.
 * If they were removed, the turn passes to the next person in the old order who is still a member.
 */
export function rosterStartPosition(
  previous: LayerRosterInput[],
  nextUserIds: string[],
  index: number,
  at: Date
): number {
  const due = scheduledMemberAt(previous, index, at);
  if (!due) return 0;
  const order = due.revision.members;
  for (let step = 0; step < order.length; step++) {
    const found = nextUserIds.indexOf(order[(due.position + step) % order.length].userId);
    if (found >= 0) return found;
  }
  return 0;
}

const rosterSelect = {
  id: true,
  effectiveFrom: true,
  startPosition: true,
  baseIndex: true,
  members: { orderBy: { position: 'asc' }, select: { userId: true, position: true } },
} satisfies Prisma.OnCallLayerRosterSelect;

/**
 * Records the layer's current membership as a new roster. Past and current shifts keep the roster
 * they had; the new one applies from the next handoff (or from now). Call it after every
 * membership write, in the same transaction.
 */
export async function recordLayerRoster(
  tx: Prisma.TransactionClient,
  layerId: string,
  timing: RosterChangeTiming = 'next-handoff',
  now: Date = new Date()
): Promise<void> {
  const layer = await tx.onCallLayer.findUnique({
    where: { id: layerId },
    select: {
      id: true,
      name: true,
      start: true,
      end: true,
      rotationLengthHours: true,
      shiftLengthHours: true,
      schedule: { select: { timeZone: true } },
      users: { orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { userId: true } },
      rosters: { orderBy: { effectiveFrom: 'asc' }, select: rosterSelect },
    },
  });
  if (!layer) return;
  const rosters: LayerRosterInput[] = layer.rosters.map(roster => ({
    ...roster,
    members: roster.members.map(member => ({ ...member, user: { name: '' } })),
  }));
  const plan = planLayerRoster(
    { ...layer, users: [], rosters },
    layer.users.map(user => user.userId),
    timing,
    now,
    layer.schedule.timeZone || 'UTC'
  );
  if (!plan) return;

  // A roster that would start at or after this one never took effect: this change replaces it.
  await tx.onCallLayerRoster.deleteMany({
    where: { layerId, effectiveFrom: { gte: plan.effectiveFrom } },
  });
  if (!plan.roster) return;
  await tx.onCallLayerRoster.create({
    data: {
      layerId,
      effectiveFrom: plan.roster.effectiveFrom,
      baseIndex: plan.roster.baseIndex,
      startPosition: plan.roster.startPosition,
      members: {
        create: plan.roster.members.map(({ userId, position }) => ({ userId, position })),
      },
    },
  });
}

/**
 * What a membership change to `nextUserIds` does to the layer's rosters, without writing anything:
 * the rosters to keep, and the new roster (null when the order is unchanged). Null when the layer
 * has ended and the change touches no shift.
 */
export function planLayerRoster(
  layer: LayerInput,
  nextUserIds: string[],
  timing: RosterChangeTiming,
  now: Date,
  timeZone: string
): { effectiveFrom: Date; kept: LayerRosterInput[]; roster: LayerRosterInput | null } | null {
  const stored = layer.rosters ?? [];
  let effectiveFrom = layer.start;
  let index = 0;
  if (stored.length && now >= layer.start) {
    const current = rotationSlotAt(layer, now, timeZone);
    if (!current) return null;
    if (timing === 'now') {
      effectiveFrom = now;
      index = current.index;
    } else {
      effectiveFrom = current.nextStart;
      index = rotationSlotAt(layer, current.nextStart, timeZone)?.index ?? current.index + 1;
    }
  }

  const kept = stored.filter(roster => roster.effectiveFrom < effectiveFrom);
  const last = normalizedLayerRosters({ ...layer, rosters: kept }).at(-1);
  if (
    kept.length &&
    last &&
    last.members.map(member => member.userId).join() === nextUserIds.join()
  ) {
    return { effectiveFrom, kept, roster: null };
  }
  const byId = new Map(
    [...layer.users, ...stored.flatMap(roster => roster.members)].map(member => [
      member.userId,
      member,
    ])
  );
  return {
    effectiveFrom,
    kept,
    roster: {
      effectiveFrom,
      baseIndex: kept.length ? index : 0,
      startPosition: kept.length
        ? rosterStartPosition(
            normalizedLayerRosters({ ...layer, rosters: kept }),
            nextUserIds,
            index,
            effectiveFrom
          )
        : 0,
      members: nextUserIds.map((userId, position) => ({
        ...(byId.get(userId) ?? { userId, user: { name: '' } }),
        userId,
        position,
      })),
    },
  };
}

/**
 * A change to the layer's start or rotation length re-numbers every slot, so stored rosters no
 * longer line up: start over with one roster from the layer start (the pre-roster behaviour).
 */
export async function resetLayerRosters(
  tx: Prisma.TransactionClient,
  layerId: string
): Promise<void> {
  await tx.onCallLayerRoster.deleteMany({ where: { layerId } });
  await recordLayerRoster(tx, layerId);
}

type RosterRow<U> = {
  effectiveFrom: Date;
  startPosition: number;
  baseIndex: number;
  members: Array<{ userId: string; position: number; user?: U | null }>;
};

/** Prisma fragment that loads a layer's rosters with the member fields a caller needs. */
export function layerRostersQuery<S extends Prisma.UserSelect>(userSelect: S) {
  return {
    orderBy: { effectiveFrom: 'asc' as const },
    select: {
      effectiveFrom: true,
      startPosition: true,
      baseIndex: true,
      members: {
        orderBy: { position: 'asc' as const },
        select: { userId: true, position: true, user: { select: userSelect } },
      },
    },
  };
}

/** Rosters as engine input; members the caller cannot page keep their place but are skipped. */
export function toLayerRosters<U>(
  rows: RosterRow<U>[] | undefined,
  toUser: (user: U | null | undefined) => LayerRosterInput['members'][number]['user'],
  isActive: (user: U | null | undefined) => boolean
): LayerRosterInput[] | undefined {
  if (!rows?.length) return undefined;
  return rows.map(row => ({
    effectiveFrom: row.effectiveFrom,
    startPosition: row.startPosition,
    baseIndex: row.baseIndex,
    members: row.members.map(member => ({
      userId: member.userId,
      position: member.position,
      user: toUser(member.user),
      active: isActive(member.user),
    })),
  }));
}
