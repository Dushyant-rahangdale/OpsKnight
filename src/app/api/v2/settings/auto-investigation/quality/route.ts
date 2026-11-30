import { z } from 'zod/v3';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { autoInvestigationQuality } from '@/lib/intelligence/auto-investigation/quality';

/** Time to evidence, inconclusive and helpful rates, spend and prompt-cache reads over recent runs. */
export const GET = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_READ,
  querySchema: z
    .object({
      days: z.coerce.number().int().min(1).max(90).optional(),
      scopeKey: z.string().max(80).optional(),
    })
    .strict(),
  handler: async ({ query }) => ({
    data: await autoInvestigationQuality(query),
    headers: { 'Cache-Control': 'private, no-store' },
  }),
});
