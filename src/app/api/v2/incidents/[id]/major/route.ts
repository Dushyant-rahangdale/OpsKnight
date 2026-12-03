import { z } from 'zod/v3';
import { defineV2Route } from '@/lib/api-v2/endpoint';
import { v2IncidentResource } from '@/lib/api-v2/incident-lifecycle';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { incidentReadWhere } from '@/lib/authorization-filters';
import { AppError } from '@/lib/errors';
import {
  MajorIncidentInputSchema,
  assertCanChangeMajorIncident,
  setMajorIncident,
} from '@/lib/incidents/major';

const paramsSchema = z.object({ id: z.string().trim().min(1).max(100) }).strict();

// The command writes the one audit record; the route adds none of its own.
async function change(
  context: {
    params: { id: string };
    actor: Parameters<typeof assertCanChangeMajorIncident>[0];
    apiKey: { name: string };
  },
  tx: Parameters<typeof setMajorIncident>[0] | undefined,
  major: boolean,
  commanderUserId?: string
) {
  if (!tx) throw new AppError({ code: 'INTERNAL_ERROR' });
  const incident = await tx.incident.findFirst({
    where: { AND: [{ id: context.params.id }, incidentReadWhere(context.actor)] },
    select: { id: true },
  });
  if (!incident) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });
  await assertCanChangeMajorIncident(context.actor, incident.id, commanderUserId);
  const { commander, ...result } = await setMajorIncident(tx, {
    incidentId: incident.id,
    major,
    // Same label as the other v2 incident commands: the timeline reads "by <key name>".
    actor: { id: context.actor.id, name: context.apiKey.name },
    source: 'API',
    commanderUserId,
  });
  return {
    data: { ...result, commanderUserId: commander?.userId ?? null },
  };
}

/** Declare a major incident (raises urgency to HIGH and priority to P1); optionally set the commander. */
export const POST = defineV2Route({
  action: AUTHORIZATION_ACTIONS.INCIDENT_MANAGE,
  paramsSchema,
  querySchema: z.object({}).strict(),
  bodySchema: MajorIncidentInputSchema,
  resourceExtractor: v2IncidentResource,
  idempotent: true,
  idempotencyRequired: true,
  handler: async ({ params, body, actor, apiKey, tx }) =>
    change({ params, actor, apiKey }, tx, true, body.commanderUserId),
});

/** Stand a major incident down; priority and urgency stay as they are. */
export const DELETE = defineV2Route({
  action: AUTHORIZATION_ACTIONS.INCIDENT_MANAGE,
  paramsSchema,
  querySchema: z.object({}).strict(),
  resourceExtractor: v2IncidentResource,
  idempotent: true,
  idempotencyRequired: true,
  handler: async ({ params, actor, apiKey, tx }) => change({ params, actor, apiKey }, tx, false),
});
