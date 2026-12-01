import { z } from 'zod/v3';
import { redactNotificationError } from '@/lib/notification-operations';
import { NotificationChannel, NotificationStatus, type Prisma } from '@prisma/client';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { buildCursorWhere, formatCursorPagination } from '@/lib/api-v2/pagination';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { AppError } from '@/lib/errors';
import prisma from '@/lib/prisma';

const querySchema = z
  .object({
    limit: z.string().optional(),
    cursor: z.string().optional(),
    channel: z.nativeEnum(NotificationChannel).optional(),
    status: z.nativeEnum(NotificationStatus).optional(),
    incidentId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

/**
 * The credential owner's own notification log: what was sent, on which channel, the outcome and
 * the latest provider attempt. Self-scoped, so it needs no notifications:read capability.
 */
export const GET = defineV2Route({
  action: AUTHORIZATION_ACTIONS.NOTIFICATION_PREFERENCES_READ,
  querySchema,
  handler: async ({ actor, query, pagination }) => {
    if (!actor.id)
      throw new AppError({
        code: 'AUTHORIZATION_DENIED',
        userMessage: 'Active user access is required.',
      });
    const filters: Prisma.NotificationWhereInput[] = [{ userId: actor.id }];
    if (query.channel) filters.push({ channel: query.channel });
    if (query.status) filters.push({ status: query.status });
    if (query.incidentId) filters.push({ incidentId: query.incidentId });
    const cursorWhere = buildCursorWhere(pagination.cursor);
    if (cursorWhere.OR) filters.push(cursorWhere as Prisma.NotificationWhereInput);

    const rows = await prisma.notification.findMany({
      where: { AND: filters },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: pagination.limit + 1,
      select: {
        id: true,
        channel: true,
        status: true,
        eventType: true,
        createdAt: true,
        sentAt: true,
        deliveredAt: true,
        failedAt: true,
        errorMsg: true,
        ackedAt: true,
        ackedVia: true,
        incident: { select: { id: true, title: true, status: true } },
        deliveryAttempts: {
          orderBy: { ordinal: 'desc' },
          take: 1,
          select: { outcome: true, provider: true, errorCode: true, finishedAt: true },
        },
      },
    });
    const items = rows.map(({ deliveryAttempts, ...row }) => ({
      ...row,
      // Provider errors can echo addresses or credentials; show the same redacted text as the UI.
      errorMsg: redactNotificationError(row.errorMsg),
      lastAttempt: deliveryAttempts[0] ?? null,
    }));
    const result = formatCursorPagination(items, pagination.limit);
    return {
      data: result.data,
      pagination: result.pagination,
      headers: { 'Cache-Control': 'private, no-store' },
    };
  },
});
