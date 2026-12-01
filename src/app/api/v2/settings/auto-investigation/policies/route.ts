import { z } from 'zod/v3';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { AppError } from '@/lib/errors';
import {
  deletePolicy,
  listPolicies,
  savePolicy,
} from '@/lib/intelligence/auto-investigation/policy';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** Every auto-investigation policy (workspace, team and service scopes) with its rules and revision. */
export const GET = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_READ,
  querySchema: z.object({}).strict(),
  handler: async () => ({ data: await listPolicies(), headers: NO_STORE }),
});

/**
 * Creates or replaces one scope's policy. `expectedRevision` is the compare-and-set (0 = must not exist), so a
 * repeated request answers 412 instead of applying twice. The rules are validated like the settings page's.
 */
export const PUT = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_MANAGE,
  querySchema: z.object({}).strict(),
  bodySchema: z
    .object({
      scopeKey: z.string().max(80),
      mode: z.enum(['OFF', 'SHADOW', 'ON']),
      inheritParent: z.boolean().optional(),
      definition: z.record(z.unknown()),
      expectedRevision: z.number().int().min(0),
      skipShadowCheck: z.boolean().optional(),
    })
    .strict(),
  handler: async ({ body, actor, apiKey }) => ({
    data: await savePolicy(body, { actorId: actor.id, source: 'API', apiClientId: apiKey.id }),
    headers: NO_STORE,
  }),
});

/** Removes one scope's policy (its parent then applies), with the same compare-and-set. */
export const DELETE = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_MANAGE,
  querySchema: z
    .object({
      scopeKey: z.string().max(80),
      expectedRevision: z.coerce.number().int().min(1),
    })
    .strict(),
  handler: async ({ query, actor, apiKey }) => {
    const deleted = await deletePolicy(query.scopeKey, query.expectedRevision, {
      actorId: actor.id,
      source: 'API',
      apiClientId: apiKey.id,
    });
    if (!deleted) throw new AppError({ code: 'RESOURCE_NOT_FOUND' });
    return { data: { deleted: true }, headers: NO_STORE };
  },
});
