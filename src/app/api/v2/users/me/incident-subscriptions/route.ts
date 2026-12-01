import { z } from 'zod/v3';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import {
  incidentSubscriptionsInput,
  readIncidentSubscriptions,
  updateIncidentSubscriptions,
} from '@/lib/notifications/subscriptions';
import { etagHeaders, requireRevisionIfMatch } from '@/lib/api-v2/concurrency';
import { AppError } from '@/lib/errors';

function requireSelf(actorId: string) {
  if (!actorId)
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'Active user access is required.',
    });
}

export const GET = defineV2Route({
  action: AUTHORIZATION_ACTIONS.NOTIFICATION_PREFERENCES_READ,
  querySchema: z.object({}).strict(),
  handler: async context => {
    requireSelf(context.actor.id);
    const data = await readIncidentSubscriptions(context.actor.id);
    return { data, headers: { ...etagHeaders(data.revision), 'Cache-Control': 'no-store' } };
  },
});

export const PUT = defineV2Route({
  action: AUTHORIZATION_ACTIONS.NOTIFICATION_PREFERENCES_MANAGE,
  querySchema: z.object({}).strict(),
  bodySchema: incidentSubscriptionsInput,
  preconditionRequired: true,
  idempotent: true,
  idempotencyRequired: true,
  replayAuthGuard: async context => requireSelf(context.actor.id),
  handler: async context => {
    requireSelf(context.actor.id);
    const data = await updateIncidentSubscriptions(context.actor.id, context.body, {
      client: context.tx,
      expectedRevision: requireRevisionIfMatch(context.req),
      actorApiKeyId: context.apiKey.id,
    });
    return { data, headers: { ...etagHeaders(data.revision), 'Cache-Control': 'no-store' } };
  },
});
