import 'server-only';
import type { Prisma } from '@prisma/client';
import { enqueueIncidentUpdateSideEffects, enqueueWarRoomSideEffects } from '@/lib/event-outbox';
import type { IncidentPriority } from '@/lib/incidents/priority';

/**
 * Canonical priority change, shared by the incident page control and bulk update so both record the
 * same timeline event, post the same war-room message and refresh the same chat cards.
 * Authorization belongs to the caller.
 * A null priority clears it ("Auto").
 */
export async function applyIncidentPriorityChange(
  tx: Prisma.TransactionClient,
  input: {
    incidentId: string;
    priority: IncidentPriority | null;
    eventMessage?: string;
    /** Who changed it, for the default timeline wording ("… by Alex"). */
    actorName?: string | null;
  }
): Promise<void> {
  const { incidentId, priority } = input;
  const by = input.actorName ? ` by ${input.actorName}` : '';
  await tx.incident.update({
    where: { id: incidentId },
    data: {
      priority,
      events: {
        create: {
          type: 'STATUS_CHANGE',
          message:
            input.eventMessage ??
            (priority
              ? `Priority updated to ${priority}${by}`
              : `Priority cleared (Unassigned)${by}`),
        },
      },
    },
  });
  // Re-render the service channel's Slack and Teams cards, which show the priority.
  await enqueueIncidentUpdateSideEffects(tx, incidentId, ['INCIDENT_UPDATE_SERVICE_NOTIFICATION']);
  await enqueueWarRoomSideEffects(tx, incidentId, [
    { effect: 'WAR_ROOM_MESSAGE', message: `🎯 *Priority updated to ${priority || 'Unassigned'}*` },
  ]);
}
