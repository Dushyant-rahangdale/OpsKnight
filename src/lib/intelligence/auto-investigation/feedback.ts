import 'server-only';
import prisma from '@/lib/prisma';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { incidentReadWhere } from '@/lib/authorization-filters';
import { AppError } from '@/lib/errors';
import { checkRateLimit } from '@/lib/rate-limit';
import { EVIDENCE_NOTE_KIND } from './view';

/** How far one verdict moves the confidence of each binding the evidence came through. */
export const FEEDBACK_STEP = { HELPFUL: 0.05, NOT_HELPFUL: -0.1 } as const;
export type AutoInvestigationVerdict = keyof typeof FEEDBACK_STEP;

/**
 * A responder's verdict on the latest auto-investigation of an incident they can read. Recorded on the decision
 * (quality reporting, promotion gate) and learned from: bindings that fed the evidence gain or lose confidence,
 * so suggestions that keep helping rank higher and auto-use thresholds react to real outcomes.
 */
export async function recordAutoInvestigationFeedback(
  actor: AuthorizationActor,
  incidentId: string,
  verdict: AutoInvestigationVerdict
): Promise<void> {
  if (!hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_SUGGESTIONS_READ))
    throw new AppError({ code: 'AUTHORIZATION_DENIED' });
  const incident = await prisma.incident.findFirst({
    where: { AND: [{ id: incidentId }, incidentReadWhere(actor)] },
    select: { id: true, serviceId: true },
  });
  if (!incident) throw new AppError({ code: 'RESOURCE_NOT_FOUND' });
  const decision = await prisma.autoInvestigationDecision.findFirst({
    where: { incidentId, mode: 'ON', completedAt: { not: null }, ranDepth: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, feedback: true },
  });
  if (!decision) throw new AppError({ code: 'RESOURCE_NOT_FOUND' });
  await prisma.autoInvestigationDecision.update({
    where: { id: decision.id },
    data: { feedback: verdict, feedbackById: actor.id, feedbackAt: new Date() },
  });
  // A changed mind replaces the earlier verdict instead of counting twice.
  if (decision.feedback === verdict) return;
  const steps = new Map<string, number>(Object.entries(FEEDBACK_STEP));
  // The verdict always counts; only 30 votes an hour per person move binding confidence, so no one can drag it.
  if (!(await checkRateLimit(`auto-investigation:feedback:${actor.id}`, 30, 3_600_000)).allowed)
    return;
  const step =
    (steps.get(verdict) ?? 0) - (decision.feedback ? (steps.get(decision.feedback) ?? 0) : 0);
  const note = await prisma.squireProactiveNote.findUnique({
    where: { incidentId_kind: { incidentId, kind: EVIDENCE_NOTE_KIND } },
    select: { content: true },
  });
  const sections =
    note?.content && typeof note.content === 'object'
      ? (Reflect.get(note.content, 'sections') as unknown)
      : null;
  const connectionIds = [
    ...new Set(
      (Array.isArray(sections) ? sections : []).flatMap(section => {
        const connection =
          section && typeof section === 'object' ? Reflect.get(section, 'connection') : null;
        const id =
          connection && typeof connection === 'object' ? Reflect.get(connection, 'id') : null;
        return typeof id === 'string' ? [id] : [];
      })
    ),
  ];
  if (!connectionIds.length) return;
  const bindings = await prisma.telemetryBinding.findMany({
    where: { serviceId: incident.serviceId, connectionId: { in: connectionIds } },
    select: { id: true, confidence: true },
  });
  for (const binding of bindings)
    await prisma.telemetryBinding.update({
      where: { id: binding.id },
      data: {
        confidence:
          Math.round(Math.min(1, Math.max(0.05, (binding.confidence ?? 0.8) + step)) * 100) / 100,
      },
    });
}
