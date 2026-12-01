import { z } from 'zod/v3';
import type { EscalationExecutionResult } from './types';

/**
 * What a person asks a manual escalation to do. Shared by every surface (web, mobile, REST v2/MCP,
 * Slack, Teams, ChatOps, Squire), so it carries no server-only imports.
 *
 * - NEXT_LEVEL fires the incident's pending policy step now.
 * - USER / TEAM / SCHEDULE page those responders without changing the owner.
 * - POLICY moves the incident onto another escalation policy, restarting at level 1.
 */
const id = z.string().trim().min(1).max(191);

export const manualEscalationTargetSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('NEXT_LEVEL') }).strict(),
  z.object({ type: z.literal('USER'), userId: id }).strict(),
  z.object({ type: z.literal('TEAM'), teamId: id }).strict(),
  z.object({ type: z.literal('SCHEDULE'), scheduleId: id }).strict(),
  z.object({ type: z.literal('POLICY'), policyId: id }).strict(),
]);

export type ManualEscalationTarget = z.infer<typeof manualEscalationTargetSchema>;
export type ManualEscalationTargetType = ManualEscalationTarget['type'];
export type ResponderPageTarget = Extract<
  ManualEscalationTarget,
  { type: 'USER' | 'TEAM' | 'SCHEDULE' }
>;

export const NEXT_LEVEL: ManualEscalationTarget = { type: 'NEXT_LEVEL' };

export function manualEscalationTargetId(target: ManualEscalationTarget): string | null {
  switch (target.type) {
    case 'USER':
      return target.userId;
    case 'TEAM':
      return target.teamId;
    case 'SCHEDULE':
      return target.scheduleId;
    case 'POLICY':
      return target.policyId;
    default:
      return null;
  }
}

/** `{type, id}` pairs (query strings, chat buttons) into a target; null when the pair is incomplete. */
export function manualEscalationTargetFrom(
  type: ManualEscalationTargetType,
  targetId?: string | null
): ManualEscalationTarget | null {
  const parsed = manualEscalationTargetSchema.safeParse(
    type === 'NEXT_LEVEL'
      ? { type }
      : {
          type,
          [type === 'USER'
            ? 'userId'
            : type === 'TEAM'
              ? 'teamId'
              : type === 'SCHEDULE'
                ? 'scheduleId'
                : 'policyId']: targetId ?? '',
        }
  );
  return parsed.success ? parsed.data : null;
}

export type ManualEscalationResult =
  | {
      requested: true;
      target: ManualEscalationTarget;
      execution: EscalationExecutionResult;
      replayed?: boolean;
      /** NEXT_LEVEL on an ACKNOWLEDGED incident withdrew the acknowledgement first. */
      unacknowledged?: boolean;
      /** Nothing changed: the incident already used the requested policy. */
      noop?: boolean;
    }
  | { requested: false; reason: 'INCIDENT_NOT_FOUND' | 'INCIDENT_NOT_ESCALATABLE' };

function people(count: number | undefined) {
  return count === 1 ? '1 person' : `${count ?? 0} people`;
}

/**
 * The one sentence every chat surface replies with, so Slack, Teams, ChatOps and Squire state the
 * real outcome (paged N / nothing to do / policy exhausted) the same way. Plain text, no markup.
 */
export function describeManualEscalation(result: ManualEscalationResult): string {
  if (!result.requested) {
    return result.reason === 'INCIDENT_NOT_FOUND'
      ? 'Incident not found.'
      : 'This incident is not open or acknowledged, so there is nothing to escalate.';
  }
  const { execution, target } = result;
  const name = execution.targetName ? `“${execution.targetName.slice(0, 80)}”` : null;
  if (target.type === 'POLICY') {
    if (result.noop)
      return `The incident already uses the ${name ?? 'selected'} escalation policy.`;
    return `Escalation policy switched to ${name ?? 'the selected policy'}; escalation restarts at level 1.`;
  }
  if (execution.escalated) {
    const unacked = result.unacknowledged ? ' The acknowledgement was withdrawn.' : '';
    if (target.type === 'NEXT_LEVEL')
      return `Escalated to level ${(execution.stepIndex ?? 0) + 1}: paged ${name ?? 'the next level'} (${people(execution.targetCount)}).${unacked}`;
    return `Paged ${name ?? 'the responders'} (${people(execution.targetCount)}). Ownership is unchanged.`;
  }
  switch (execution.outcome) {
    case 'COMPLETED':
      return 'No further escalation levels: the escalation policy is exhausted.';
    case 'NO_POLICY':
    case 'RESPONDER_ROUTE_NONE':
      return 'This incident has no escalation policy to advance.';
    case 'ALREADY_CLAIMED':
      return 'An escalation step is already being paged; nothing new was sent.';
    case 'SUPERSEDED':
      return 'The incident changed while escalating, so nothing was paged.';
    case 'NO_ELIGIBLE_RESPONDERS':
      return `Nobody was available to page${name ? ` for ${name}` : ''}.`;
    default:
      return `Nobody new was paged (${(execution.reason ?? execution.outcome).slice(0, 160)}).`;
  }
}
