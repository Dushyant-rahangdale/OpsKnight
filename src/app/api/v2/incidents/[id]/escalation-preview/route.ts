import { z } from 'zod/v3';
import prisma from '@/lib/prisma';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { enforceV2Authorization } from '@/lib/api-v2/rbac';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { AppError } from '@/lib/errors';
import { manualEscalationTargetFrom } from '@/lib/escalation/manual-target';
import { previewIncidentEscalation } from '@/lib/escalation/preview';

// Only a POLICY target needs it, so it is not one of the route's mandatory (catalog) actions.
const POLICY_TARGET_ACTION = AUTHORIZATION_ACTIONS.ESCALATION_POLICY_READ;

/** Who POST /escalate would page for the same target, without paging anyone. */
export const GET = defineV2Route({
  action: AUTHORIZATION_ACTIONS.INCIDENT_ESCALATE,
  paramsSchema: z.object({ id: z.string().trim().min(1).max(100) }).strict(),
  querySchema: z
    .object({
      targetType: z
        .enum(['NEXT_LEVEL', 'USER', 'TEAM', 'SCHEDULE', 'POLICY'])
        .default('NEXT_LEVEL'),
      targetId: z.string().trim().min(1).max(191).optional(),
    })
    .strict(),
  resourceExtractor: async ({ params }) => {
    const incident = await prisma.incident.findUnique({
      where: { id: params.id },
      select: {
        assigneeId: true,
        teamId: true,
        visibility: true,
        service: { select: { teamId: true } },
        watchers: { select: { userId: true } },
      },
    });
    if (!incident) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });
    return {
      type: 'incident' as const,
      assigneeId: incident.assigneeId,
      assignedTeamId: incident.teamId,
      serviceTeamId: incident.service.teamId,
      visibility: incident.visibility,
      watcherIds: incident.watchers.map(watcher => watcher.userId),
      id: params.id,
    };
  },
  handler: async ({ params, query, actor }) => {
    const target = manualEscalationTargetFrom(query.targetType, query.targetId);
    if (!target)
      throw new AppError({
        code: 'VALIDATION_FAILED',
        userMessage: `targetId is required when targetType is ${query.targetType}.`,
      });
    // Naming a policy reveals its level 1: the credential needs escalation-policies:read too.
    if (target.type === 'POLICY') enforceV2Authorization(actor, POLICY_TARGET_ACTION);
    return {
      data: await previewIncidentEscalation({ incidentId: params.id, actorId: actor.id, target }),
    };
  },
});
