import { z } from 'zod/v3';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { simulatePolicy } from '@/lib/intelligence/auto-investigation/simulate';

/** Replays recent incidents through a candidate policy (nothing is saved or run) with estimated spend. */
export const POST = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_READ,
  querySchema: z.object({}).strict(),
  bodySchema: z
    .object({
      scopeKey: z.string().max(80),
      mode: z.enum(['OFF', 'SHADOW', 'ON']),
      inheritParent: z.boolean().optional(),
      definition: z.record(z.unknown()),
      days: z.number().int().min(1).max(30).optional(),
    })
    .strict(),
  handler: async ({ body }) => ({
    data: await simulatePolicy(body),
    headers: { 'Cache-Control': 'private, no-store' },
  }),
});
