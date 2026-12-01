import { z } from 'zod/v3';
import prisma from '@/lib/prisma';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';

/** Recent auto-investigation decisions, newest first: rule, depth, outcome, cost and feedback. */
export const GET = defineV2Route({
  action: AUTHORIZATION_ACTIONS.AUTO_INVESTIGATION_READ,
  querySchema: z
    .object({
      incidentId: z.string().max(64).optional(),
      scopeKey: z.string().max(80).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    })
    .strict(),
  handler: async ({ query }) => ({
    data: await prisma.autoInvestigationDecision.findMany({
      where: {
        ...(query.incidentId ? { incidentId: query.incidentId } : {}),
        ...(query.scopeKey ? { scopeKey: query.scopeKey } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit ?? 50,
      select: {
        id: true,
        incidentId: true,
        createdAt: true,
        completedAt: true,
        scopeKey: true,
        ruleId: true,
        policyRevision: true,
        mode: true,
        trigger: true,
        depth: true,
        ranDepth: true,
        outcome: true,
        estimatedCostMicros: true,
        costMicros: true,
        evidenceMs: true,
        linkedIncidentId: true,
        feedback: true,
      },
    }),
    headers: { 'Cache-Control': 'private, no-store' },
  }),
});
