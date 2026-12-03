import { describe, expect, it } from 'vitest';
import { explainDependencyEvidence } from '@/lib/intelligence/helpers/dependency-explain';
import {
  businessServiceModellingFacts,
  rankMemberSuggestions,
  upstreamDependents,
} from '@/lib/intelligence/helpers/business-service-modelling';

describe('explainDependencyEvidence', () => {
  const observed = {
    type: 'co_occurrence',
    windowMinutes: 15,
    coOccurrences: 7,
    lookbackDays: 30,
    lift: 4.23,
    downstreamIncidents: 9,
  };

  it('reads observer evidence as one sentence with names and lift', () => {
    expect(
      explainDependencyEvidence(observed, { upstream: 'Payments', downstream: 'Checkout' })
    ).toBe(
      'Incidents on Payments were followed by incidents on Checkout within 15 minutes 7 times in 30 days (4.2× more often than chance).'
    );
  });

  it('uses generic wording without names and drops missing or non-informative parts', () => {
    expect(explainDependencyEvidence({ type: 'co_occurrence', coOccurrences: 1, lift: 0.8 })).toBe(
      'Incidents on the first service were followed by incidents on the second service once.'
    );
    expect(explainDependencyEvidence({ ...observed, lift: 25.6 })).toContain('(26× more often');
  });

  it('falls back to the short reading for declared and unknown shapes', () => {
    expect(explainDependencyEvidence({ type: 'declared', source: 'backstage' })).toBe(
      'Declared by an operator (backstage).'
    );
    expect(explainDependencyEvidence({ type: 'co_occurrence' })).toBe(
      'Observed from incidents opening together.'
    );
    expect(explainDependencyEvidence({ type: 'co_occurrence', coOccurrences: 'x' })).toBe(
      'Observed from incidents opening together.'
    );
    expect(explainDependencyEvidence(null)).toBeNull();
    expect(explainDependencyEvidence([1, 2])).toBeNull();
    expect(explainDependencyEvidence({ type: 'other' })).toBeNull();
  });
});

describe('business-service member suggestions', () => {
  // checkout -> payments -> ledger -> archive; search -> payments; checkout -> cache (member)
  const edges = [
    { downstreamServiceId: 'checkout', upstreamServiceId: 'payments' },
    { downstreamServiceId: 'payments', upstreamServiceId: 'ledger' },
    { downstreamServiceId: 'ledger', upstreamServiceId: 'archive' },
    { downstreamServiceId: 'search', upstreamServiceId: 'payments' },
    { downstreamServiceId: 'checkout', upstreamServiceId: 'cache' },
    { downstreamServiceId: 'payments', upstreamServiceId: 'checkout' },
  ];

  it('walks two hops upstream of critical members only, skipping members', () => {
    const dependents = upstreamDependents({
      criticalMemberIds: ['checkout', 'search'],
      memberIds: ['checkout', 'search', 'cache', 'logs'],
      edges,
    });
    expect(Object.fromEntries(dependents)).toEqual({ payments: 2, ledger: 2 });
    expect(upstreamDependents({ criticalMemberIds: [], memberIds: ['checkout'], edges }).size).toBe(
      0
    );
  });

  it('counts only services beyond the hops health already tracks', () => {
    // Tracked to 1 hop: payments is already covered; ledger (2) and archive (3) are new coverage.
    const dependents = upstreamDependents({
      criticalMemberIds: ['checkout'],
      memberIds: ['checkout', 'cache'],
      edges,
      minHops: 2,
      maxHops: 3,
    });
    expect(Object.fromEntries(dependents)).toEqual({ ledger: 1, archive: 1 });
  });

  it('ranks by dependents, then incidents, then name, keeping readable services only', () => {
    const ranked = rankMemberSuggestions(
      new Map([
        ['payments', 2],
        ['ledger', 2],
        ['hidden', 5],
        ['archive', 1],
      ]),
      new Map([
        ['ledger', 4],
        ['payments', 1],
      ]),
      new Map([
        ['payments', 'Payments'],
        ['ledger', 'Ledger'],
        ['archive', 'Archive'],
      ])
    );
    expect(ranked.map(s => [s.name, s.dependents, s.incidents])).toEqual([
      ['Ledger', 2, 4],
      ['Payments', 2, 1],
      ['Archive', 1, 0],
    ]);
  });

  it('states the suggestions and hand-marked coverage as plain facts', () => {
    const facts = businessServiceModellingFacts({
      name: 'Online store',
      criticalMembers: 2,
      trackedHops: 3,
      suggestions: [{ serviceId: 'p', name: 'Payments', dependents: 2, incidents: 1 }],
      manual: { total: 5, covered: 3 },
    });
    expect(facts).toContain(
      'Payments: 2 of 2 critical members depend on it; 1 incident in 90 days.'
    );
    expect(facts).toContain(
      'With these added, 3 of the 5 incidents marked by hand in 90 days would have been flagged automatically, if they met its urgency and priority threshold.'
    );
    expect(facts).toContain('up to 3 hops upstream');
    expect(
      businessServiceModellingFacts({
        name: 'Online store',
        criticalMembers: 0,
        trackedHops: 3,
        suggestions: [],
        manual: { total: 0, covered: 0 },
      })
    ).toContain('no critical members yet');
  });
});
