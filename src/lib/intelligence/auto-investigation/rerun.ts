import 'server-only';
import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { incidentReadWhere } from '@/lib/authorization-filters';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { getAiSettings } from '../ai/settings';
import { resolveEffectivePolicy } from '../settings/service';
import { enqueueWorkItems, WORK_KINDS, MAX_WORK_ATTEMPTS, type WorkKind } from '../jobs/work-queue';
import { signalIntelligenceIncident } from '../jobs/wake-publisher';
import { proactiveSubject } from '../memory/proactive';
import { investigationContentSchema } from '../memory/proactive-content';
import { getSquireServicePolicy } from '../memory/settings';
import { MATCH_TRIGGERS, parseDefinition, type Trigger } from './contract';
import { selectRule } from './evaluate';
import { buildFacts, loadIncidentForFacts } from './facts';
import { policyChain, servicesGovernedByPolicy } from './policy';

type Client = Prisma.TransactionClient | typeof prisma;

export type RerunInvestigationOutcome = 'requested' | 'unavailable' | 'review_required' | 'off';

export interface InvestigationRerunTarget {
  kind: WorkKind;
  subjectKey: string;
}

const OPEN_STATUSES = new Set(['OPEN', 'ACKNOWLEDGED']);

/**
 * Determines which investigation worker should handle a forced re-run for `incidentId`, or `null` when neither
 * an applicable ON AutoInvestigationPolicy rule nor an active legacy SquireServicePolicy investigation applies.
 */
export async function resolveInvestigationRerunTarget(
  incidentId: string,
  client: Client = prisma,
  now = new Date()
): Promise<InvestigationRerunTarget | null> {
  const incident = await client.incident.findUnique({
    where: { id: incidentId },
    select: {
      serviceId: true,
      teamId: true,
      status: true,
      service: { select: { teamId: true } },
    },
  });
  if (!incident) return null;

  const effectivePolicy = await resolveEffectivePolicy(incident.serviceId, client);
  if (effectivePolicy.effectiveMode === 'OFF') return null;

  const teamId = incident.teamId ?? incident.service.teamId;
  const chain = await policyChain(incident.serviceId, teamId, client);
  const forFacts = await loadIncidentForFacts(client as Prisma.TransactionClient, incidentId);
  if (!forFacts) return null;

  if (chain.length > 0) {
    const prevDecision = await client.autoInvestigationDecision.findFirst({
      where: { incidentId },
      orderBy: { createdAt: 'desc' },
      select: { trigger: true },
    });
    const trigger: Trigger =
      prevDecision && (MATCH_TRIGGERS as readonly string[]).includes(prevDecision.trigger)
        ? (prevDecision.trigger as Trigger)
        : 'CREATED';
    const workspace = chain.find(policy => policy.scopeKey === 'WORKSPACE');
    const extraction = parseDefinition(workspace?.definition ?? {}).extraction;
    const facts = buildFacts(forFacts, trigger, extraction);
    const selection = selectRule(chain, facts, now);
    if (
      selection.kind === 'rule' &&
      selection.policy.mode === 'ON' &&
      selection.rule.action.depth !== 'NONE' &&
      !(selection.rule.action.onlyIfStillOpen && !OPEN_STATUSES.has(incident.status))
    ) {
      return { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: incidentId };
    }
  }

  // Fallback for services configured only via the legacy per-service investigation switch.
  const legacyPolicy = await getSquireServicePolicy(incident.serviceId, client);
  if (!legacyPolicy.investigationEnabled) return null;
  const aiSettings = await getAiSettings(client).catch(() => null);
  if (!aiSettings?.enabled || !aiSettings.squireEnabled || !aiSettings.squireInvestigationEnabled) {
    return null;
  }

  const [existingNote, governed, decisions] = await Promise.all([
    client.squireProactiveNote.findUnique({
      where: { incidentId_kind: { incidentId, kind: 'INVESTIGATION' } },
      select: { content: true },
    }),
    servicesGovernedByPolicy([{ serviceId: incident.serviceId, teamId }], client),
    client.autoInvestigationDecision.findMany({
      where: { incidentId },
      select: { mode: true, ruleId: true },
      take: 20,
    }),
  ]);
  if (investigationContentSchema.safeParse(existingNote?.content).data?.auto) return null;
  if (governed.has(incident.serviceId) && decisions.some(row => row.mode === 'ON' && row.ruleId !== null)) {
    return null;
  }

  return {
    kind: WORK_KINDS.SQUIRE_PROACTIVE,
    subjectKey: proactiveSubject('INVESTIGATION', incidentId),
  };
}

/** Whether `incidentId` currently has an active automatic or legacy investigation policy that can be re-run. */
export async function canRequestInvestigationRerun(
  incidentId: string,
  client: Client = prisma
): Promise<boolean> {
  return Boolean(await resolveInvestigationRerunTarget(incidentId, client));
}

/**
 * Queues a forced re-run of automatic investigation for one readable incident.
 * Routes to AUTO_INVESTIGATION when an ON policy rule matches, or SQUIRE_PROACTIVE for legacy-enabled services,
 * and rejects incidents without an applicable investigation configuration as `'off'`.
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
      select: { id: true },
    });
    if (!incident) return 'unavailable' as const;

    const target = await resolveInvestigationRerunTarget(incidentId, tx);
    if (!target) return 'off' as const;

    const failed = await tx.intelligenceWorkItem.findFirst({
      where: {
        subjectKey: target.subjectKey,
        kind: target.kind,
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
      [{ kind: target.kind, subjectKey: target.subjectKey, force: true, priority: 10 }],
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
