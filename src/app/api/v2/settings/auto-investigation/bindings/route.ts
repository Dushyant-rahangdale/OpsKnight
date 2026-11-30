import { z } from 'zod/v3';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { AppError } from '@/lib/errors';
import {
  deleteBinding,
  listBindings,
  saveBinding,
} from '@/lib/intelligence/auto-investigation/bindings';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** Telemetry bindings, optionally for one service. */
export const GET = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_READ,
  querySchema: z.object({ serviceId: z.string().max(64).optional() }).strict(),
  handler: async ({ query }) => ({
    data: await listBindings(query.serviceId ? { serviceId: query.serviceId } : {}),
    headers: NO_STORE,
  }),
});

/** Creates (no id, expectedRevision 0) or updates one binding; saving a suggestion accepts it. */
export const PUT = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_MANAGE,
  querySchema: z.object({}).strict(),
  bodySchema: z
    .object({
      id: z.string().max(64).optional(),
      serviceId: z.string().max(64),
      connectionId: z.string().max(64),
      environment: z.string().max(64).optional(),
      selector: z.record(z.unknown()).optional(),
      recipes: z.array(z.record(z.unknown())).max(20).nullable().optional(),
      enabled: z.boolean().optional(),
      expectedRevision: z.number().int().min(0),
    })
    .strict(),
  handler: async ({ body, actor, apiKey }) => ({
    data: await saveBinding(body, { actorId: actor.id, source: 'API', apiClientId: apiKey.id }),
    headers: NO_STORE,
  }),
});

export const DELETE = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_MANAGE,
  querySchema: z
    .object({ id: z.string().max(64), expectedRevision: z.coerce.number().int().min(1) })
    .strict(),
  handler: async ({ query, actor, apiKey }) => {
    const deleted = await deleteBinding(query.id, query.expectedRevision, {
      actorId: actor.id,
      source: 'API',
      apiClientId: apiKey.id,
    });
    if (!deleted) throw new AppError({ code: 'RESOURCE_NOT_FOUND' });
    return { data: { deleted: true }, headers: NO_STORE };
  },
});
