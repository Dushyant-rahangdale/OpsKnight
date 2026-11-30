import type { IncidentUrgency } from '@prisma/client';
import type { SupportHoursDecision } from './support-hours';
import { AppError } from '@/lib/errors/app-error';

export type IncidentEngagementDecision = {
  urgency: IncidentUrgency;
  trafficClass: 'CRITICAL' | 'STANDARD' | 'DEFERABLE';
  supportHoursState: SupportHoursDecision['state'];
  earliestDeliveryAt: Date;
  deferred: boolean;
  reason: string;
};

/** Policy decision only. Provider/channel selection remains in escalation and notification config. */
export function resolveIncidentEngagement(input: {
  urgency: IncidentUrgency;
  supportHours: SupportHoursDecision;
  now: Date;
}): IncidentEngagementDecision {
  if (
    input.urgency === 'LOW' &&
    input.supportHours.state === 'OUTSIDE' &&
    input.supportHours.nextSupportAt === null
  ) {
    // Rejected on purpose (never silently dropped); a typed error gives callers a 400 and a reason.
    throw new AppError({
      code: 'INCIDENT_INVALID_ARGUMENT',
      userMessage:
        'LOW urgency cannot be deferred: support hours have no open window ahead. Use MEDIUM or HIGH urgency, or review the support-hours exceptions.',
    });
  }
  const trafficClass =
    input.urgency === 'HIGH' ? 'CRITICAL' : input.urgency === 'LOW' ? 'DEFERABLE' : 'STANDARD';
  const deferred =
    input.urgency === 'LOW' &&
    input.supportHours.state === 'OUTSIDE' &&
    input.supportHours.nextSupportAt !== null;
  return {
    urgency: input.urgency,
    trafficClass,
    supportHoursState: input.supportHours.state,
    earliestDeliveryAt: deferred ? input.supportHours.nextSupportAt! : input.now,
    deferred,
    reason: deferred
      ? 'LOW urgency deferred until support hours'
      : input.urgency === 'HIGH'
        ? 'HIGH urgency bypasses interruption deferral'
        : 'Standard engagement path',
  };
}
