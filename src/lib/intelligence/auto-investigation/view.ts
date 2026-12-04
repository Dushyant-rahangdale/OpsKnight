import 'server-only';
import prisma from '@/lib/prisma';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { incidentReadWhere } from '@/lib/authorization-filters';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { connectionReadWhere } from '../connectors/service';
import { evidencePackSchema, type EvidencePack } from './evidence';

export const EVIDENCE_NOTE_KIND = 'EVIDENCE';

async function canReadIncident(actor: AuthorizationActor, incidentId: string): Promise<boolean> {
  let readable;
  try {
    readable = incidentReadWhere(actor);
  } catch {
    return false;
  }
  return Boolean(
    await prisma.incident.findFirst({
      where: { AND: [{ id: incidentId }, readable] },
      select: { id: true },
    })
  );
}

/**
 * A stored pack as `actor` may see it: only the sections read through connections they may use themselves (a
 * connection can be limited to some teams). Sections built from OpsKnight's own data (changes, the alert) stay.
 */
async function packForActor(
  actor: AuthorizationActor,
  content: unknown
): Promise<EvidencePack | null> {
  const parsed = evidencePackSchema.safeParse(content);
  if (!parsed.success) return null;
  const pack = parsed.data;
  const ids = [
    ...new Set([
      ...pack.sections.flatMap(section => (section.connection ? [section.connection.id] : [])),
      ...pack.missing.flatMap(gap => (gap.connectionId ? [gap.connectionId] : [])),
    ]),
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
  const missing = pack.missing
    .filter(gap => !gap.connectionId || allowed.has(gap.connectionId))
    .map(gap =>
      gap.connectionId || gap.global || gap.reason === 'NO_BINDING'
        ? gap
        : {
            reason: gap.reason,
            detail:
              'A source was not read; legacy gap details are unavailable for permission filtering.',
          }
    );
  return { ...pack, sections, missing };
}

const evidenceNote = (incidentId: string) =>
  prisma.squireProactiveNote.findUnique({
    where: { incidentId_kind: { incidentId, kind: EVIDENCE_NOTE_KIND } },
    select: { content: true },
  });

/** The incident's evidence pack as `actor` may see it, only when they can read the incident. */
export async function readEvidencePackForActor(
  actor: AuthorizationActor,
  incidentId: string
): Promise<EvidencePack | null> {
  if (!(await canReadIncident(actor, incidentId))) return null;
  const note = await evidenceNote(incidentId);
  return note ? packForActor(actor, note.content) : null;
}

export interface DestinationDeliveryView {
  target: string;
  status: 'queued' | 'delivered' | 'suppressed' | 'failed';
  reason?: string;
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
  feedback: string | null;
  delivery: DestinationDeliveryView[];
}

function parseDeliveryView(facts: unknown): DestinationDeliveryView[] {
  if (!facts || typeof facts !== 'object') return [];
  const delivery = Reflect.get(facts, 'delivery');
  if (!delivery || typeof delivery !== 'object') return [];
  const raw = Reflect.get(delivery, 'destinations');
  if (!Array.isArray(raw)) return [];
  const result: DestinationDeliveryView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const target = Reflect.get(item, 'target');
    const status = Reflect.get(item, 'status');
    const reason = Reflect.get(item, 'reason');
    if (
      typeof target === 'string' &&
      (status === 'queued' || status === 'delivered' || status === 'suppressed' || status === 'failed')
    ) {
      result.push({
        target,
        status,
        ...(typeof reason === 'string' && reason ? { reason } : {}),
      });
    }
  }
  return result;
}

/**
 * The evidence and the latest few decisions for the incident page; null when there are none or the viewer may
 * not see them. `incidentReadable`: the caller already read the incident through this viewer's rules.
 */
export async function getAutoInvestigationForActor(
  actor: AuthorizationActor,
  incidentId: string,
  options: { incidentReadable?: boolean } = {}
): Promise<{ evidence: EvidencePack | null; decisions: AutoInvestigationDecisionView[] } | null> {
  if (!hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_SUGGESTIONS_READ)) return null;
  // Two small reads first: most incidents have neither, and then nothing else is queried.
  const [note, decisions] = await Promise.all([
    evidenceNote(incidentId),
    prisma.autoInvestigationDecision.findMany({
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
        feedback: true,
        facts: true,
      },
    }),
  ]);
  if (!note && decisions.length === 0) return null;
  if (!options.incidentReadable && !(await canReadIncident(actor, incidentId))) return null;
  const evidence = note ? await packForActor(actor, note.content) : null;
  if (!evidence && decisions.length === 0) return null;
  return {
    evidence,
    decisions: decisions.map(({ facts, ...row }) => ({
      ...row,
      delivery: parseDeliveryView(facts),
    })),
  };
}
