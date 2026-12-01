import type { OnCallCoverRequestStatus, Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { runSerializableTransaction } from '@/lib/db-utils';
import { AppError } from '@/lib/errors';
import {
  CAPABILITIES,
  assertPageableUser,
  capabilitiesOf,
  isAppRole,
  type Capability,
} from '@/lib/authorization';
import { logAudit } from '@/lib/audit';
import { logger } from '@/lib/logger';
import { createInAppNotifications } from '@/lib/in-app-notifications';
import { formatDateTime } from '@/lib/timezone';
import { createScheduleOverrideMutation } from '@/lib/schedules/mutations';
import { loadScheduleRelation } from '@/lib/schedules/capabilities';
import {
  effectiveAccessSelect,
  resolveEffectiveAccess,
  type ActiveGrantSource,
  type CustomRoleSource,
} from '@/lib/access/effective';
import { accessPolicySnapshot, getAccessControlSettings } from '@/lib/access/settings';

type Tx = Prisma.TransactionClient;

export type CoverActor = { id: string; role: string; capabilities?: readonly Capability[] };

export const COVER_REQUEST_NOTE_MAX = 500;
export const COVER_REQUEST_MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;
/** Pending requests listed on one schedule page; requests are short-lived, so this is generous. */
export const COVER_REQUEST_LIST_LIMIT = 50;
export const COVER_REQUEST_EXPIRY_BATCH = 200;
/** In-app rows link here (src/lib/notification-links.ts); entityId is the schedule id. */
export const COVER_REQUEST_NOTIFICATION_ENTITY = 'SCHEDULE_COVER_REQUEST';

const requestSelect = {
  id: true,
  scheduleId: true,
  requesterId: true,
  targetUserId: true,
  start: true,
  end: true,
  status: true,
  schedule: { select: { name: true, timeZone: true } },
  requester: { select: { name: true } },
} satisfies Prisma.OnCallCoverRequestSelect;

type LoadedRequest = Prisma.OnCallCoverRequestGetPayload<{ select: typeof requestSelect }>;

function notFound(requestId: string) {
  return new AppError({
    code: 'RESOURCE_NOT_FOUND',
    userMessage: 'This cover request no longer exists.',
    details: { requestId },
  });
}

const CLOSED_MESSAGES: Record<Exclude<OnCallCoverRequestStatus, 'REQUESTED'>, string> = {
  ACCEPTED: 'Someone has already accepted this cover request.',
  DECLINED: 'This cover request was declined.',
  CANCELLED: 'This cover request was cancelled.',
  EXPIRED: 'This cover request expired when its coverage period started.',
};

function assertOpen(request: Pick<LoadedRequest, 'id' | 'status' | 'start'>, now: Date) {
  if (request.status !== 'REQUESTED') {
    throw new AppError({
      code: 'RESOURCE_CONFLICT',
      userMessage: CLOSED_MESSAGES[request.status],
      details: { requestId: request.id, status: request.status },
    });
  }
  if (request.start <= now) {
    throw new AppError({
      code: 'RESOURCE_CONFLICT',
      userMessage: CLOSED_MESSAGES.EXPIRED,
      details: { requestId: request.id, status: 'EXPIRED' },
    });
  }
}

function denied(userMessage: string, details: Record<string, unknown>) {
  return new AppError({ code: 'SCHEDULE_OVERRIDE_ACCESS_DENIED', userMessage, details });
}

function isOperator(actor: CoverActor) {
  const capabilities = capabilitiesOf(actor);
  return {
    admin: capabilities.includes(CAPABILITIES.ADMIN_MANAGE),
    operator:
      capabilities.includes(CAPABILITIES.ADMIN_MANAGE) ||
      capabilities.includes(CAPABILITIES.OPERATIONS_MANAGE),
  };
}

/** Whether a role may take on-call coverage (accepting a cover request creates an override for them). */
export function canTakeOnCallCover(user: { role: string; capabilities?: readonly Capability[] }) {
  return isOperator({ id: '', ...user }).operator;
}

/** Load with a user so `canStoredUserTakeCover` sees custom roles and active grants, as accept does. */
export const coverAccessSelect = () => ({ role: true, ...effectiveAccessSelect() }) as const;

/**
 * The same effective capabilities the signed-in actor gets (built-in role + custom role + active
 * grants), for a user loaded with `coverAccessSelect`. Call `primeCoverAccessPolicy` once first.
 */
export function canStoredUserTakeCover(user: {
  role: string;
  customRole?: CustomRoleSource;
  accessGrants?: readonly ActiveGrantSource[];
}) {
  if (!isAppRole(user.role)) return false;
  const access = resolveEffectiveAccess({ ...user, role: user.role }, accessPolicySnapshot());
  return canTakeOnCallCover({ role: access.role, capabilities: [...access.capabilities] });
}

export const primeCoverAccessPolicy = () => getAccessControlSettings();

function rangeText(request: Pick<LoadedRequest, 'start' | 'end' | 'schedule'>) {
  const tz = request.schedule.timeZone;
  return `${formatDateTime(request.start, tz, { format: 'short' })} – ${formatDateTime(request.end, tz, { format: 'short', includeTimeZone: true })}`;
}

async function notify(
  tx: Tx,
  request: Pick<LoadedRequest, 'id' | 'scheduleId'>,
  event: string,
  userIds: string[],
  title: string,
  message: string
) {
  await createInAppNotifications(
    {
      userIds,
      type: 'SCHEDULE',
      title,
      message,
      entityType: COVER_REQUEST_NOTIFICATION_ENTITY,
      entityId: request.scheduleId,
      dedupeKey: `schedule-cover:${request.id}:${event}`,
    },
    tx
  );
}

/** Active leads of the teams whose services page this schedule ("schedule owners"). */
async function scheduleOwnerIds(tx: Tx, scheduleId: string): Promise<string[]> {
  const owners = await tx.teamMember.findMany({
    where: {
      role: 'OWNER',
      user: { status: 'ACTIVE' },
      team: {
        services: { some: { policy: { steps: { some: { targetScheduleId: scheduleId } } } } },
      },
    },
    select: { userId: true },
    take: 50,
  });
  return owners.map(owner => owner.userId);
}

async function scheduleMemberIds(tx: Tx, scheduleId: string): Promise<string[]> {
  const members = await tx.onCallLayerUser.findMany({
    where: { user: { status: 'ACTIVE' }, layer: { scheduleId } },
    select: { userId: true, user: { select: coverAccessSelect() } },
    take: 500,
  });
  // Only people who could accept hear about an open request.
  await primeCoverAccessPolicy();
  return [
    ...new Set(
      members.filter(member => canStoredUserTakeCover(member.user)).map(member => member.userId)
    ),
  ];
}

export type RequestCoverInput = {
  scheduleId: string;
  /** Null asks everyone on the schedule; the first to accept covers. */
  targetUserId: string | null;
  start: Date;
  end: Date;
  note?: string | null;
};

export async function requestScheduleCover(
  input: RequestCoverInput,
  actor: CoverActor,
  now: Date = new Date()
) {
  const note = input.note?.trim() || null;
  if (note && note.length > COVER_REQUEST_NOTE_MAX) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage: `Keep the note under ${COVER_REQUEST_NOTE_MAX} characters.`,
      fields: [{ field: 'note', code: 'too_long', message: 'Note is too long.' }],
    });
  }
  if (input.end <= input.start) {
    throw new AppError({ code: 'VALIDATION_FAILED', userMessage: 'End must be after start.' });
  }
  if (input.start <= now) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage:
        'Cover requests must start in the future. For cover that starts now, add an override directly.',
      fields: [{ field: 'start', code: 'in_past', message: 'Choose a future start.' }],
    });
  }
  if (input.end.getTime() - input.start.getTime() > COVER_REQUEST_MAX_RANGE_MS) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage: 'A cover request can span at most 31 days.',
    });
  }
  if (input.targetUserId === actor.id) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage: 'Choose a teammate other than yourself.',
      fields: [{ field: 'targetUserId', code: 'same_responder', message: 'Choose a teammate.' }],
    });
  }

  return runSerializableTransaction(async tx => {
    const relation = await loadScheduleRelation(tx, input.scheduleId, actor.id);
    if (!relation) {
      throw new AppError({ code: 'SCHEDULE_NOT_FOUND', userMessage: 'Schedule not found.' });
    }
    // The override replaces the requester, which the override command only allows for someone in a layer.
    if (!relation.isAssignedMember || !isOperator(actor).operator) {
      throw denied('Only responders assigned to this schedule can request cover.', {
        scheduleId: input.scheduleId,
        userId: actor.id,
      });
    }

    if (input.targetUserId) {
      const target = await tx.user.findUnique({
        where: { id: input.targetUserId },
        select: { id: true, name: true, status: true, ...coverAccessSelect() },
      });
      if (!target || target.status !== 'ACTIVE') {
        throw new AppError({
          code: 'SCHEDULE_RESPONDER_NOT_ACTIVE',
          userMessage: 'That teammate is not active.',
          fields: [
            {
              field: 'targetUserId',
              code: 'inactive_or_missing',
              message: 'Choose an active teammate.',
            },
          ],
        });
      }
      assertPageableUser(target);
      await primeCoverAccessPolicy();
      if (!canStoredUserTakeCover(target)) {
        throw new AppError({
          code: 'VALIDATION_FAILED',
          userMessage: `${target.name}'s role cannot take on-call coverage. Choose a responder.`,
          fields: [{ field: 'targetUserId', code: 'role', message: 'Choose a responder.' }],
        });
      }
    }

    const overlapping = await tx.onCallCoverRequest.findFirst({
      where: {
        scheduleId: input.scheduleId,
        requesterId: actor.id,
        status: 'REQUESTED',
        start: { lt: input.end },
        end: { gt: input.start },
      },
      select: { id: true },
    });
    if (overlapping) {
      throw new AppError({
        code: 'RESOURCE_CONFLICT',
        userMessage: 'You already have an open cover request that overlaps this period.',
        action: 'Cancel it first, or pick a different period.',
        details: { existingRequestId: overlapping.id },
      });
    }

    const created = await tx.onCallCoverRequest.create({
      data: {
        scheduleId: input.scheduleId,
        requesterId: actor.id,
        targetUserId: input.targetUserId,
        start: input.start,
        end: input.end,
        note,
      },
      select: requestSelect,
    });

    await logAudit(
      {
        action: 'schedule.cover.requested',
        entityType: 'SCHEDULE',
        entityId: input.scheduleId,
        actorId: actor.id,
        details: {
          requestId: created.id,
          targetUserId: input.targetUserId,
          start: input.start.toISOString(),
          end: input.end.toISOString(),
        },
      },
      tx
    );

    const recipients = input.targetUserId
      ? [input.targetUserId]
      : (await scheduleMemberIds(tx, input.scheduleId)).filter(id => id !== actor.id);
    await notify(
      tx,
      created,
      'requested',
      recipients,
      'Cover requested',
      `${created.requester.name} asks ${input.targetUserId ? 'you' : 'for someone'} to cover ${rangeText(created)} on ${created.schedule.name}.${note ? ` Note: ${note}` : ''}`
    );

    return created;
  });
}

async function loadRequest(requestId: string, db: Pick<Tx, 'onCallCoverRequest'> = prisma) {
  const request = await db.onCallCoverRequest.findUnique({
    where: { id: requestId },
    select: requestSelect,
  });
  if (!request) throw notFound(requestId);
  return request;
}

/**
 * Accepts a cover request. The override is created by the canonical override command, so its
 * duplicate and overlapping-replacement checks apply; the request is claimed in the same
 * serializable transaction, so when two people accept an open request only one wins.
 */
export async function acceptScheduleCover(
  requestId: string,
  actor: CoverActor,
  now: Date = new Date()
) {
  const snapshot = await loadRequest(requestId);
  let accepted: LoadedRequest = snapshot;

  const override = await createScheduleOverrideMutation(
    {
      scheduleId: snapshot.scheduleId,
      userId: actor.id,
      replacesUserId: snapshot.requesterId,
      start: snapshot.start,
      end: snapshot.end,
    },
    async (tx, created) => {
      const claimed = await tx.onCallCoverRequest.updateMany({
        where: { id: requestId, status: 'REQUESTED' },
        data: {
          status: 'ACCEPTED',
          acceptedById: actor.id,
          overrideId: created.id,
          respondedAt: now,
        },
      });
      if (claimed.count !== 1) {
        throw new AppError({ code: 'RESOURCE_CONFLICT', userMessage: CLOSED_MESSAGES.ACCEPTED });
      }

      await logAudit(
        {
          action: 'schedule.cover.accepted',
          entityType: 'SCHEDULE',
          entityId: snapshot.scheduleId,
          actorId: actor.id,
          details: {
            requestId,
            overrideId: created.id,
            userId: actor.id,
            replacesUserId: snapshot.requesterId,
            start: snapshot.start.toISOString(),
            end: snapshot.end.toISOString(),
          },
        },
        tx
      );

      const acceptor = await tx.user.findUnique({
        where: { id: actor.id },
        select: { name: true },
      });
      const owners = await scheduleOwnerIds(tx, snapshot.scheduleId);
      await notify(
        tx,
        snapshot,
        'accepted',
        [snapshot.requesterId, ...owners].filter(id => id !== actor.id),
        'Cover accepted',
        `${acceptor?.name ?? 'A teammate'} covers ${snapshot.requester.name} on ${snapshot.schedule.name}, ${rangeText(snapshot)}.`
      );
    },
    async tx => {
      // Re-read inside every attempt: a retry after a lost race sees the winner's ACCEPTED.
      accepted = await loadRequest(requestId, tx);
      assertOpen(accepted, now);
      const { operator } = isOperator(actor);
      if (accepted.targetUserId) {
        if (accepted.targetUserId !== actor.id) {
          throw denied('This cover request was sent to someone else.', { requestId });
        }
        if (!operator) throw denied('Your role cannot take on-call coverage.', { requestId });
      } else {
        if (accepted.requesterId === actor.id) {
          throw new AppError({
            code: 'VALIDATION_FAILED',
            userMessage: 'You cannot accept your own cover request.',
          });
        }
        const relation = await loadScheduleRelation(tx, accepted.scheduleId, actor.id);
        if (!relation?.isAssignedMember || !operator) {
          throw denied('Only responders on this schedule can accept an open cover request.', {
            requestId,
          });
        }
      }
    }
  );

  return { request: { ...accepted, status: 'ACCEPTED' as const }, override };
}

async function closeRequest(
  requestId: string,
  actor: CoverActor,
  status: 'DECLINED' | 'CANCELLED',
  now: Date
) {
  return runSerializableTransaction(async tx => {
    const request = await loadRequest(requestId, tx);
    assertOpen(request, now);

    if (status === 'DECLINED') {
      if (!request.targetUserId) {
        throw new AppError({
          code: 'VALIDATION_FAILED',
          userMessage:
            'An open request has no one to decline it. Leave it for someone else to accept.',
        });
      }
      if (request.targetUserId !== actor.id) {
        throw denied('Only the teammate who was asked can decline.', { requestId });
      }
    } else if (request.requesterId !== actor.id && !isOperator(actor).admin) {
      throw denied('Only the person who asked for cover can cancel the request.', { requestId });
    }

    const changed = await tx.onCallCoverRequest.updateMany({
      where: { id: requestId, status: 'REQUESTED' },
      data: { status, respondedAt: now },
    });
    if (changed.count !== 1) throw notFound(requestId);

    await logAudit(
      {
        action: status === 'DECLINED' ? 'schedule.cover.declined' : 'schedule.cover.cancelled',
        entityType: 'SCHEDULE',
        entityId: request.scheduleId,
        actorId: actor.id,
        details: {
          requestId,
          requesterId: request.requesterId,
          targetUserId: request.targetUserId,
        },
      },
      tx
    );

    if (status === 'DECLINED') {
      await notify(
        tx,
        request,
        'declined',
        [request.requesterId],
        'Cover declined',
        `Your cover request on ${request.schedule.name} (${rangeText(request)}) was declined. You are still on call.`
      );
    } else {
      const recipients = request.targetUserId
        ? [request.targetUserId]
        : await scheduleMemberIds(tx, request.scheduleId);
      await notify(
        tx,
        request,
        'cancelled',
        recipients.filter(id => id !== actor.id),
        'Cover request cancelled',
        `${request.requester.name} no longer needs cover on ${request.schedule.name} (${rangeText(request)}).`
      );
    }

    return { ...request, status };
  });
}

export function declineScheduleCover(requestId: string, actor: CoverActor, now: Date = new Date()) {
  return closeRequest(requestId, actor, 'DECLINED', now);
}

export function cancelScheduleCover(requestId: string, actor: CoverActor, now: Date = new Date()) {
  return closeRequest(requestId, actor, 'CANCELLED', now);
}

/**
 * Cron sweep: a request nobody accepted before its period starts expires, and the requester is
 * told they are still on call. Bounded per tick; the status fence keeps it idempotent.
 */
export async function expireScheduleCoverRequests(now: Date = new Date()): Promise<number> {
  const due = await prisma.onCallCoverRequest.findMany({
    where: { status: 'REQUESTED', start: { lte: now } },
    select: requestSelect,
    orderBy: { start: 'asc' },
    take: COVER_REQUEST_EXPIRY_BATCH,
  });
  if (due.length === 0) return 0;

  let expired = 0;
  // One small transaction per request, so a race with an accept retries only that row.
  for (const request of due) {
    let changed = false;
    try {
      changed = await runSerializableTransaction(async tx => {
        const updated = await tx.onCallCoverRequest.updateMany({
          where: { id: request.id, status: 'REQUESTED' },
          data: { status: 'EXPIRED', respondedAt: now },
        });
        if (updated.count !== 1) return false;
        await logAudit(
          {
            action: 'schedule.cover.expired',
            entityType: 'SCHEDULE',
            entityId: request.scheduleId,
            details: { requestId: request.id, requesterId: request.requesterId },
          },
          tx
        );
        await notify(
          tx,
          request,
          'expired',
          [request.requesterId],
          'Cover request expired',
          `No one accepted your cover request on ${request.schedule.name} (${rangeText(request)}). You are still on call.`
        );
        return true;
      });
    } catch (error) {
      // One bad row must not stop the rest of the batch; it is retried next tick.
      logger.warn('[CoverRequests] Failed to expire a cover request', {
        requestId: request.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    if (changed) expired += 1;
  }
  return expired;
}

/** Open requests on one schedule for its page, soonest first. Bounded. */
export async function listOpenScheduleCoverRequests(scheduleId: string, now: Date = new Date()) {
  return prisma.onCallCoverRequest.findMany({
    where: { scheduleId, status: 'REQUESTED', start: { gt: now } },
    select: {
      id: true,
      requesterId: true,
      targetUserId: true,
      start: true,
      end: true,
      note: true,
      createdAt: true,
      requester: { select: { name: true } },
      targetUser: { select: { name: true } },
    },
    orderBy: { start: 'asc' },
    take: COVER_REQUEST_LIST_LIMIT,
  });
}

export type OpenCoverRequest = Awaited<ReturnType<typeof listOpenScheduleCoverRequests>>[number];
