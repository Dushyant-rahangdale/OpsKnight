import { describeEvidence } from '@/lib/intelligence/dependencies/graph';

const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

const times = (value: number) => (value === 1 ? 'once' : `${value} times`);

/**
 * One plain sentence on why a dependency was suggested, read from its stored evidence JSON (written by the
 * dependency observer). Deterministic; unknown or malformed shapes fall back to the short evidence reading,
 * then to null. Names are the viewer-readable service names; generic wording is used without them.
 */
export function explainDependencyEvidence(
  evidence: unknown,
  names?: { upstream: string; downstream: string }
): string | null {
  const e =
    evidence && typeof evidence === 'object' && !Array.isArray(evidence)
      ? (evidence as Record<string, unknown>)
      : null;
  const together = num(e?.coOccurrences);
  if (e?.type !== 'co_occurrence' || together === null || together < 1) {
    const fallback = describeEvidence(evidence);
    return fallback ? `${fallback}.` : null;
  }
  const window = num(e.windowMinutes);
  const days = num(e.lookbackDays);
  const lift = num(e.lift);
  const first = names ? `incidents on ${names.upstream}` : 'incidents on the first service';
  const then = names ? `incidents on ${names.downstream}` : 'incidents on the second service';
  let sentence = `${first.charAt(0).toUpperCase()}${first.slice(1)} were followed by ${then}`;
  if (window !== null) sentence += ` within ${window} minute${window === 1 ? '' : 's'}`;
  sentence += ` ${times(together)}`;
  if (days !== null) sentence += ` in ${days} day${days === 1 ? '' : 's'}`;
  if (lift !== null && lift > 1)
    sentence += ` (${lift < 10 ? lift.toFixed(1) : Math.round(lift)}× more often than chance)`;
  return `${sentence}.`;
}
