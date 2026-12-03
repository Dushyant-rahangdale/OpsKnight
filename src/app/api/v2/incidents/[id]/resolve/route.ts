import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import {
  apiV2Error,
  apiV2Success,
  authenticateV2Request,
  enforceV2Authorization,
  enforceV2RateLimit,
  idempotencyResponseHeaders,
  logV2Audit,
  IncidentResolveV2Schema,
} from '@/lib/api-v2';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { executeIdempotentIncidentLifecycleCommand } from '@/lib/incidents/idempotent-commands';
import { v2IncidentResource } from '@/lib/api-v2/incident-lifecycle';
import { withV2Observability } from '@/lib/api-v2/observability';

export const POST = withV2Observability(async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { apiKey, actor } = await authenticateV2Request(req);
    const rlHeaders = await enforceV2RateLimit(apiKey.id, 'WRITE');
    enforceV2Authorization(actor, AUTHORIZATION_ACTIONS.INCIDENT_RESOLVE);

    const { id } = await params;
    // Unknown and unreadable incidents are both 404; relations, roles and paging count.
    enforceV2Authorization(
      actor,
      AUTHORIZATION_ACTIONS.INCIDENT_RESOLVE,
      await v2IncidentResource({ actor, params: { id } })
    );

    const body = await req.json().catch(() => ({}));
    const validated = IncidentResolveV2Schema.parse(body);

    const idempotencyKey = req.headers.get('idempotency-key')?.trim();
    const execution = await executeIdempotentIncidentLifecycleCommand(
      {
        incidentId: id,
        command: 'RESOLVE',
        source: 'REST_API',
        actor: { id: actor.id, name: apiKey.name },
        expectedStatus: validated.expectedStatus,
        resolutionNote: validated.resolutionNote,
        resolutionKind: validated.resolutionKind,
      },
      idempotencyKey ? { key: idempotencyKey, principalId: apiKey.id } : undefined,
      tx =>
        logV2Audit({
          action: 'incident.resolved',
          entityType: 'INCIDENT',
          entityId: id,
          actorId: actor.id,
          apiKeyId: apiKey.id,
          details: {
            resolutionNote: validated.resolutionNote ?? null,
            resolutionKind: validated.resolutionKind ?? null,
          },
          tx,
        })
    );

    const updated = await prisma.incident.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        urgency: true,
        resolvedAt: true,
        updatedAt: true,
      },
    });

    const headers = {
      ...rlHeaders,
      ...idempotencyResponseHeaders(execution.replayed),
    };

    return apiV2Success(updated, { headers });
  } catch (error) {
    return apiV2Error(error, req);
  }
});
