import 'server-only';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { incidentReadWhere } from '@/lib/authorization-filters';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { resolveEffectivePolicy } from '../settings/service';
import { enqueueWorkItems, WORK_KINDS, MAX_WORK_ATTEMPTS } from '../jobs/work-queue';
import { signalIntelligenceIncident } from '../jobs/wake-publisher';

export type RerunInvestigationOutcome = 'requested' | 'unavailable' | 'review_required' | 'off';

/**
 * Queues a forced re-run of automatic investigation for one readable incident.
 * Bypasses conclusion reuse and correlated dedup while still honoring active OFF policies and dead-letter review.
 */
export async function requestAutoInvestigationRerun(
  actor: AuthorizationActor,
  incidentId: string
): Promise<RerunInvestigationOutcome> {
  if (
    actor.status !== 'ACTIVE' ||
    actor.apiKey ||
    !hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_MANAGE)
  ) {
    return 'unavailable';
  }
  const outcome = await prisma.$transaction(async tx => {
    const incident = await tx.incident.findFirst({
      where: { AND: [{ id: incidentId }, incidentReadWhere(actor)] },
      select: { serviceId: true },
    });
    if (!incident) return 'unavailable' as const;
    const policy = await resolveEffectivePolicy(incident.serviceId, tx);
    if (policy.effectiveMode === 'OFF') return 'off' as const;
    const failed = await tx.intelligenceWorkItem.findFirst({
      where: {
        subjectKey: incidentId,
        kind: WORK_KINDS.AUTO_INVESTIGATION,
        OR: [
          { quarantinedAt: { not: null } },
          { failedAt: { not: null } },
          { attempts: { gte: MAX_WORK_ATTEMPTS } },
        ],
      },
      select: { id: true },
    });
    if (failed) return 'review_required' as const;
    await enqueueWorkItems(
      [{ kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: incidentId, force: true, priority: 10 }],
      tx
    );
    await logAudit(
      {
        action: 'intelligence.auto_investigation.rerun_requested',
        entityType: 'INCIDENT',
        entityId: incidentId,
        actorId: actor.id,
        source: 'UI',
      },
      tx
    );
    return 'requested' as const;
  });
  if (outcome === 'requested') {
    signalIntelligenceIncident(incidentId);
  }
  return outcome;
}
