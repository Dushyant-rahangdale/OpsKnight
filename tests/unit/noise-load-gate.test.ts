import { describe, expect, it } from 'vitest';
import { changesSuppressOrDropBehavior } from '@/lib/intelligence/noise-controls/versioning';
import { evaluateCandidateNoiseEffectiveness } from '../load/noise-load-gate';
import type { NoiseControlDefinition } from '@/lib/intelligence/noise-controls/contract';

const baseDef: NoiseControlDefinition = {
  schemaVersion: 1,
  allowHighUrgency: false,
  contentDedup: { enabled: false, windowSeconds: 900, requireLabelSubset: false },
  flapping: { enabled: false, threshold: 5, windowSeconds: 300, keyOnFingerprint: false },
  storm: { enabled: false, threshold: 5, windowSeconds: 60, topology: false, holdSeconds: 30 },
  orchestration: { rules: [] },
};

describe('noise control load effectiveness gate', () => {
  it('fails the gate when lookups fail open above 1% even if HTTP paging succeeds cleanly', () => {
    const result = evaluateCandidateNoiseEffectiveness(
      [
        {
          noiseFailOpen: { timeout: 15, cache_cold: 5 },
          noiseDecisions: 0,
          noiseHookWait: { evaluations: 100, meanMs: 6.2 },
        },
      ],
      { noiseControls: true, noiseProfile: 'all' }
    );
    expect(result.lookupSuccessRate).toBe(0.8);
    expect(result.breaches).toHaveLength(1);
    expect(result.breaches[0]).toMatch(/lookup success rate 80\.0% < 99\.0%/);
  });

  it('fails the gate if noise controls ran zero evaluations when enabled', () => {
    const result = evaluateCandidateNoiseEffectiveness(
      [{ noiseFailOpen: {}, noiseDecisions: 0, noiseHookWait: { evaluations: 0, meanMs: 0 } }],
      { noiseControls: true }
    );
    expect(result.breaches).toContain('noise controls ran 0 pre-paging evaluations in candidate runs');
  });

  it('passes when all lookups succeed', () => {
    const result = evaluateCandidateNoiseEffectiveness(
      [{ noiseFailOpen: {}, noiseDecisions: 0, noiseHookWait: { evaluations: 200, meanMs: 1.4 } }],
      { noiseControls: true }
    );
    expect(result.lookupSuccessRate).toBe(1);
    expect(result.breaches).toEqual([]);
  });
});

describe('changesSuppressOrDropBehavior', () => {
  it('detects edits to live suppression, flapping, storm, dedup, or drop rules', () => {
    const withDrop: NoiseControlDefinition = {
      ...baseDef,
      orchestration: {
        rules: [
          {
            id: 'drop-debug',
            name: 'Drop debug',
            enabled: true,
            coversCritical: false,
            conditions: [{ field: 'summary', op: 'contains', value: 'debug' }],
            actions: [{ type: 'DROP' }],
          },
        ],
      },
    };
    expect(
      changesSuppressOrDropBehavior(
        { mode: 'ON', definition: baseDef },
        { mode: 'ON', definition: withDrop }
      )
    ).toBe(true);

    const changedCondition: NoiseControlDefinition = {
      ...withDrop,
      orchestration: {
        rules: [
          {
            ...withDrop.orchestration.rules[0]!,
            conditions: [{ field: 'summary', op: 'contains', value: 'trace' }],
          },
        ],
      },
    };
    expect(
      changesSuppressOrDropBehavior(
        { mode: 'ON', definition: withDrop },
        { mode: 'ON', definition: changedCondition }
      )
    ).toBe(true);

    // Benign tagging rule does NOT trigger suppression/drop readiness check.
    const withTag: NoiseControlDefinition = {
      ...baseDef,
      orchestration: {
        rules: [
          {
            id: 'tag-info',
            name: 'Tag info',
            enabled: true,
            coversCritical: false,
            conditions: [{ field: 'summary', op: 'exists' }],
            actions: [{ type: 'SET_LABEL', key: 'env', value: 'dev' }],
          },
        ],
      },
    };
    expect(
      changesSuppressOrDropBehavior(
        { mode: 'ON', definition: baseDef },
        { mode: 'ON', definition: withTag }
      )
    ).toBe(false);
  });
});
