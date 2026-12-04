export interface CandidateNoiseSample {
  noiseFailOpen: Record<string, number>;
  noiseDecisions: number;
  noiseHookWait: { evaluations: number; meanMs: number };
}

export interface NoiseEffectivenessResult {
  evaluations: number;
  failOpenCount: number;
  lookupSuccessRate: number;
  decisions: number;
  breaches: string[];
}

export const MIN_NOISE_LOOKUP_SUCCESS_RATE = 0.99;

/**
 * Evaluates whether pre-paging noise controls were actually effective during candidate bursts.
 * Catching fail-open / timeout regressions prevents silent ineffective controls even when HTTP paging
 * continues with zero failures and low latency.
 */
export function evaluateCandidateNoiseEffectiveness(
  samples: readonly CandidateNoiseSample[],
  options: {
    noiseControls: boolean;
    noiseProfile?: string;
    minLookupSuccessRate?: number;
  }
): NoiseEffectivenessResult {
  const minRate = options.minLookupSuccessRate ?? MIN_NOISE_LOOKUP_SUCCESS_RATE;
  let evaluations = 0;
  let failOpenCount = 0;
  let decisions = 0;
  for (const sample of samples) {
    evaluations += sample.noiseHookWait.evaluations;
    decisions += sample.noiseDecisions;
    for (const [reason, count] of Object.entries(sample.noiseFailOpen)) {
      if (reason !== 'off') failOpenCount += count;
    }
  }
  const lookupSuccessRate =
    evaluations > 0 ? Math.max(0, (evaluations - failOpenCount) / evaluations) : 0;
  const breaches: string[] = [];
  if (options.noiseControls) {
    if (evaluations === 0) {
      breaches.push('noise controls ran 0 pre-paging evaluations in candidate runs');
    } else if (lookupSuccessRate < minRate) {
      breaches.push(
        `noise control lookup success rate ${(lookupSuccessRate * 100).toFixed(1)}% < ${(minRate * 100).toFixed(1)}% (${failOpenCount}/${evaluations} failed open)`
      );
    }
  }
  return {
    evaluations,
    failOpenCount,
    lookupSuccessRate: Math.round(lookupSuccessRate * 10_000) / 10_000,
    decisions,
    breaches,
  };
}
