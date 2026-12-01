import { z } from 'zod/v3';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { listPolicyVersions } from '@/lib/intelligence/auto-investigation/policy';

/** Saved revisions of one scope's policy, newest first. */
export const GET = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_READ,
  querySchema: z
    .object({
      scopeKey: z.string().max(80),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    })
    .strict(),
  handler: async ({ query }) => ({
    data: await listPolicyVersions(query.scopeKey, query.limit ?? 20),
    headers: { 'Cache-Control': 'private, no-store' },
  }),
});
