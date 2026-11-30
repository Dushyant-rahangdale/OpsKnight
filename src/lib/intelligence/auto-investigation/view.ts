import 'server-only';
import prisma from '@/lib/prisma';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { incidentReadWhere } from '@/lib/authorization-filters';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { connectionReadWhere } from '../connectors/service';
import { evidencePackSchema, type EvidencePack } from './evidence';

export const EVIDENCE_NOTE_KIND = 'EVIDENCE';

/**
 * The incident's evidence pack as `actor` may see it: only when they can read the incident, and only the
 * sections read through connections they may use themselves (a connection can be limited to some teams).
 * Sections built from OpsKnight's own data (changes, the alert) stay.
 */
export async function readEvidencePackForActor(
  actor: AuthorizationActor,
  incidentId: string
): Promise<EvidencePack | null> {
  let readable;
  try {
    readable = incidentReadWhere(actor);
  } catch {
    return null;
  }
  const incident = await prisma.incident.findFirst({
    where: { AND: [{ id: incidentId }, readable] },
    select: { id: true },
  });
  if (!incident) return null;
  const note = await prisma.squireProactiveNote.findUnique({
    where: { incidentId_kind: { incidentId, kind: EVIDENCE_NOTE_KIND } },
    select: { content: true },
  });
  const parsed = evidencePackSchema.safeParse(note?.content);
  if (!parsed.success) return null;
  const pack = parsed.data;
  const ids = [
    ...new Set(
      pack.sections.flatMap(section => (section.connection ? [section.connection.id] : []))
    ),
  ];
  const where = connectionReadWhere(actor);
  const allowed = new Set(
    ids.length && where
      ? (
          await prisma.observabilityConnection.findMany({
            where: { AND: [{ id: { in: ids } }, where] },
            select: { id: true },
          })
        ).map(row => row.id)
      : []
  );
  const sections = pack.sections.filter(
    section => !section.connection || allowed.has(section.connection.id)
  );
  return { ...pack, sections };
}

export interface AutoInvestigationDecisionView {
  createdAt: Date;
  completedAt: Date | null;
  mode: string;
  trigger: string;
  depth: string;
  ranDepth: string | null;
  outcome: string;
  ruleId: string | null;
  scopeKey: string | null;
  costMicros: number | null;
  linkedIncidentId: string | null;
}

/** The evidence and the latest few decisions for the incident page; null when the viewer may not see them. */
export async function getAutoInvestigationForActor(
  actor: AuthorizationActor,
  incidentId: string
): Promise<{ evidence: EvidencePack | null; decisions: AutoInvestigationDecisionView[] } | null> {
  if (!hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_SUGGESTIONS_READ)) return null;
  const evidence = await readEvidencePackForActor(actor, incidentId);
  // readEvidencePackForActor already proved the incident readable when it found a pack; otherwise check here.
  if (!evidence) {
    let readable;
    try {
      readable = incidentReadWhere(actor);
    } catch {
      return null;
    }
    const visible = await prisma.incident.findFirst({
      where: { AND: [{ id: incidentId }, readable] },
      select: { id: true },
    });
    if (!visible) return null;
  }
  const decisions = await prisma.autoInvestigationDecision.findMany({
    where: { incidentId },
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: {
      createdAt: true,
      completedAt: true,
      mode: true,
      trigger: true,
      depth: true,
      ranDepth: true,
      outcome: true,
      ruleId: true,
      scopeKey: true,
      costMicros: true,
      linkedIncidentId: true,
    },
  });
  if (!evidence && decisions.length === 0) return null;
  return { evidence, decisions };
}
