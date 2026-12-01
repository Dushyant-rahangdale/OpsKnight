/**
 * Move one incident onto another escalation policy.
 *
 * Reuses the automation pin (IncidentAutomationDecision, LIVE, with a responder snapshot) that
 * routing.ts already honours for incidents an automation rule routed: the escalation engine,
 * the policy step remapper and the pinned-policy readers all treat the incident as pinned, so a
 * later edit of the service's default policy cannot move it back. The run restarts at level 1
 * under a new generation, which retires every job of the old run.
 */
import { Prisma, type EscalationTargetType } from '@prisma/client';
import { AppError } from '../errors';
import { runSerializableTransaction } from '../db-utils';
import { captureResponderSnapshot } from './automation-snapshot';
import { resolveIncidentResponderRouting } from './routing';
import { restartEscalationAtFirstStep, resumeEscalationExecution } from './repository';
import { escalationDueAt } from './state';
import { resolveEscalationTargetDetailed } from './target-resolution';
import { privateIncidentNonReaders } from './responder-page';
import type { EscalationExecutionResult } from './types';

type PolicyStepTarget = {
  targetType: EscalationTargetType;
  targetUserId: string | null;
  targetTeamId: string | null;
  targetScheduleId: string | null;
  notifyOnlyTeamLead: boolean;
};

/**
 * People any level of a policy would page who cannot open this private incident (none for a public
 * one). Every level counts: the run, and each repeat, walks them all.
 */
export async function policyNonReaders(
  incidentId: string,
  visibility: string,
  steps: readonly PolicyStepTarget[]
): Promise<string[]> {
  if (visibility !== 'PRIVATE') return [];
  const userIds = new Set<string>();
  for (const step of steps) {
    const targetId = step.targetUserId ?? step.targetTeamId ?? step.targetScheduleId;
    if (!targetId) continue;
    const resolution = await resolveEscalationTargetDetailed({
      targetType: step.targetType,
      targetId,
      notifyOnlyTeamLead: step.notifyOnlyTeamLead,
    });
    if (resolution.outcome === 'RESOLVED') for (const id of resolution.userIds) userIds.add(id);
  }
  return privateIncidentNonReaders(incidentId, visibility, [...userIds]);
}

export const privatePolicySwitchMessage = (count: number) =>
  `${count === 1 ? 'One person' : `${count} people`} paged by that policy cannot see this private incident. Give them access or choose another policy.`;

export async function switchIncidentEscalationPolicy(input: {
  incidentId: string;
  policyId: string;
  actor: { userId: string; name?: string | null };
  now?: Date;
}): Promise<{ execution: EscalationExecutionResult; noop: boolean }> {
  return runSerializableTransaction(async tx => {
    const now = input.now ?? new Date();
    const incident = await tx.incident.findUnique({
      where: { id: input.incidentId },
      select: { status: true, serviceId: true, visibility: true },
    });
    if (!incident) throw new AppError({ code: 'INCIDENT_NOT_FOUND' });
    if (incident.status === 'RESOLVED')
      throw new AppError({
        code: 'INCIDENT_INVALID_TRANSITION',
        userMessage: 'A resolved incident cannot switch escalation policy. Reopen it first.',
      });
    const policy = await tx.escalationPolicy.findUnique({
      where: { id: input.policyId },
      select: { id: true, name: true, archivedAt: true },
    });
    if (!policy || policy.archivedAt) throw new AppError({ code: 'ESCALATION_POLICY_NOT_FOUND' });

    let snapshot: Awaited<ReturnType<typeof captureResponderSnapshot>>;
    try {
      snapshot = await captureResponderSnapshot(tx, policy.id);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Pinned escalation policy '))
        throw new AppError({ code: 'INCIDENT_INVALID_ARGUMENT', userMessage: error.message });
      throw error;
    }
    const firstStep = snapshot.steps.at(0);
    if (!firstStep)
      throw new AppError({
        code: 'INCIDENT_INVALID_ARGUMENT',
        userMessage: 'That escalation policy has no steps, so it cannot page anyone.',
      });

    // A broken pin is exactly what a switch repairs, so it does not block one.
    const current = await resolveIncidentResponderRouting(
      input.incidentId,
      incident.serviceId,
      tx
    ).catch(() => null);
    const currentPolicyName = current?.type === 'NO_ESCALATION' ? null : current?.policy?.name;
    if (current && current.type !== 'NO_ESCALATION' && current.policy?.id === policy.id)
      return {
        noop: true,
        execution: {
          outcome: 'STEP_SCHEDULED' as const,
          escalated: false,
          reason: 'The incident already uses this escalation policy',
          targetName: policy.name,
          targetType: 'POLICY',
        },
      };

    // A switch must not push a private incident to people who cannot open it.
    const blocked = await policyNonReaders(input.incidentId, incident.visibility, snapshot.steps);
    if (blocked.length > 0)
      throw new AppError({
        code: 'VALIDATION_FAILED',
        userMessage: privatePolicySwitchMessage(blocked.length),
      });

    const existing = await tx.incidentAutomationDecision.findUnique({
      where: { incidentId: input.incidentId },
      select: { mode: true, escalationPolicyId: true, summary: true },
    });
    const previousSummary =
      existing?.summary && typeof existing.summary === 'object' && !Array.isArray(existing.summary)
        ? (existing.summary as Prisma.JsonObject)
        : {};
    const summary = {
      ...previousSummary,
      responderPolicy: snapshot,
      manualPolicySwitch: {
        policyId: policy.id,
        previousPolicyId: existing?.escalationPolicyId ?? current?.policy?.id ?? null,
        previousMode: existing?.mode ?? null,
        actorId: input.actor.userId,
        at: now.toISOString(),
      },
    } as Prisma.InputJsonObject;
    const pin = {
      mode: 'LIVE' as const,
      routeType: 'ESCALATION_POLICY' as const,
      escalationPolicyId: policy.id,
      escalationPolicyNameSnapshot: policy.name,
      summary,
    };
    await tx.incidentAutomationDecision.upsert({
      where: { incidentId: input.incidentId },
      update: pin,
      create: {
        ...pin,
        incidentId: input.incidentId,
        serviceId: incident.serviceId,
        evaluationAt: now,
      },
    });

    // Acknowledged, snoozed or suppressed incidents keep their paused state; the next
    // unacknowledge/unsnooze/unsuppress resumes from level 1 of the new policy.
    const open = incident.status === 'OPEN';
    const dueAt = escalationDueAt(now, firstStep.delayMinutes);
    await restartEscalationAtFirstStep(tx, { incidentId: input.incidentId, open, dueAt });
    const actorLabel = input.actor.name?.trim() || 'a responder';
    await tx.incidentEvent.create({
      data: {
        incidentId: input.incidentId,
        type: 'ESCALATED',
        message: `Escalation policy switched${
          currentPolicyName ? ` from ${currentPolicyName}` : ''
        } to ${policy.name} by ${actorLabel}; escalation restarts at level 1`,
      },
    });
    if (open)
      await resumeEscalationExecution(tx, {
        incidentId: input.incidentId,
        reason: 'Superseded by an escalation policy switch',
      });

    return {
      noop: false,
      execution: {
        outcome: open ? ('STEP_SCHEDULED' as const) : ('PAUSED' as const),
        escalated: false,
        reason: open
          ? 'Level 1 of the new policy is scheduled'
          : 'Level 1 of the new policy runs when the incident is open again',
        targetName: policy.name,
        targetType: 'POLICY',
        stepIndex: 0,
        ...(open ? { nextEscalationAt: dueAt } : {}),
      },
    };
  });
}
