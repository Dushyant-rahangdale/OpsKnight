/** Deterministic "Needs attention" score for the services list: what to look at first, and why. */

export type ServiceAttentionInput = {
  /** Open incidents the viewer can see, by urgency. */
  open: { HIGH: number; MEDIUM: number; LOW: number };
  /** Open incidents with nobody assigned. */
  unassignedOpen: number;
  hasEscalationPolicy: boolean;
  integrationCount: number;
};

const WEIGHT = { HIGH: 5, MEDIUM: 3, LOW: 1, unassigned: 3, noPolicy: 4, noIntegration: 1 };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Higher is more urgent; `reasons` lists each contributing factor in plain words. */
export function serviceAttention(input: ServiceAttentionInput): {
  score: number;
  reasons: string[];
} {
  const reasons: string[] = [];
  let score = 0;
  for (const urgency of ['HIGH', 'MEDIUM', 'LOW'] as const) {
    // eslint-disable-next-line security/detect-object-injection -- urgency is a closed literal
    const count = input.open[urgency];
    if (!count) continue;
    // eslint-disable-next-line security/detect-object-injection -- urgency is a closed literal
    score += count * WEIGHT[urgency];
    reasons.push(`${plural(count, `${urgency.toLowerCase()}-urgency incident`)} open`);
  }
  if (input.unassignedOpen) {
    score += input.unassignedOpen * WEIGHT.unassigned;
    reasons.push(`${plural(input.unassignedOpen, 'open incident')} unassigned`);
  }
  if (!input.hasEscalationPolicy) {
    score += WEIGHT.noPolicy;
    reasons.push('No escalation policy');
  }
  if (!input.integrationCount) {
    score += WEIGHT.noIntegration;
    reasons.push('No integration sends alerts');
  }
  return { score, reasons };
}
