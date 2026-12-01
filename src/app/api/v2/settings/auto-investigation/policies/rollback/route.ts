import { z } from 'zod/v3';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { rollbackPolicy } from '@/lib/intelligence/auto-investigation/policy';

/** Restores an earlier revision of one scope's policy as a new revision. */
export const POST = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_MANAGE,
  querySchema: z.object({}).strict(),
  bodySchema: z
    .object({
      scopeKey: z.string().max(80),
      revision: z.number().int().min(1),
      expectedRevision: z.number().int().min(1),
    })
    .strict(),
  handler: async ({ body, actor, apiKey }) => ({
    data: await rollbackPolicy(body.scopeKey, body.revision, body.expectedRevision, {
      actorId: actor.id,
      source: 'API',
      apiClientId: apiKey.id,
    }),
    headers: { 'Cache-Control': 'private, no-store' },
  }),
});
