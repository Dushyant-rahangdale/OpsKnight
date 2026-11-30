import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { jsonError, jsonOk } from '@/lib/api-response';
import { AppError, isAppError } from '@/lib/errors';
import { assertTeamManager } from '@/lib/rbac';
import { logger, withRequestContext } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';

const MAX_RESULTS = 50;
const RATE_LIMIT_MAX = 60; // typeahead searches per minute per manager
const RATE_LIMIT_WINDOW_MS = 60_000;
const LEGACY_NOT_FOUND_MESSAGE =
  'The requested item could not be found. It may have been deleted or you may not have access to it.';

async function getAvailableUsers(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: teamId } = await params;
    const manager = await assertTeamManager(teamId);
    // Team owners without directory access can search here, so bound how fast they can sweep it.
    const rate = await checkRateLimit(
      `api:team-available-users:${manager.id}`,
      RATE_LIMIT_MAX,
      RATE_LIMIT_WINDOW_MS
    );
    if (!rate.allowed) {
      const retryAfter = Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000));
      return jsonError('Too many searches. Try again shortly.', 429, { retryAfter }, {
        'Retry-After': String(retryAfter),
      });
    }
    const query = (req.nextUrl.searchParams.get('q') || '').trim().slice(0, 100);
    const requestedLimit = Number(req.nextUrl.searchParams.get('limit')) || 20;
    const limit = Math.max(1, Math.min(requestedLimit, MAX_RESULTS));

    const team = await prisma.team.findUnique({ where: { id: teamId }, select: { id: true } });
    if (!team) {
      return jsonError(
        new AppError({
          code: 'RESOURCE_NOT_FOUND',
          userMessage: LEGACY_NOT_FOUND_MESSAGE,
          details: { resource: 'team', teamId },
        })
      );
    }

    const users = await prisma.user.findMany({
      where: {
        // Adding a member requires an active user, so an invited one would only fail when picked.
        status: 'ACTIVE',
        teamMemberships: { none: { teamId } },
        ...(query.length > 0
          ? {
              OR: [
                { name: { contains: query, mode: 'insensitive' as const } },
                { email: { contains: query, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      orderBy: [{ name: 'asc' }, { email: 'asc' }],
      take: limit + 1,
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        avatarUrl: true,
        gender: true,
      },
    });

    return jsonOk({ users: users.slice(0, limit), hasMore: users.length > limit });
  } catch (error) {
    logger.error('team.available_users.search_failed', {
      error,
      errorCode: isAppError(error) ? error.code : 'INTERNAL_ERROR',
    });
    if (isAppError(error)) return jsonError(error);
    return jsonError('Unable to search the user directory', 500);
  }
}

export const GET = withRequestContext(getAvailableUsers, 'api.teams.available-users');
