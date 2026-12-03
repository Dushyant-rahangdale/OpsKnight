import { describe, expect, it } from 'vitest';
import {
  serviceSetupSuggestions,
  type SetupPeer,
} from '@/lib/intelligence/helpers/service-setup-suggestions';
import {
  roundTarget,
  serviceTuningFacts,
  serviceTuningStats,
  serviceTuningSteps,
  type TuningIncident,
} from '@/lib/intelligence/helpers/service-tuning';

const peer = (overrides: Partial<SetupPeer>): SetupPeer => ({
  name: 'Peer',
  sameTier: false,
  policyName: null,
  integrationTypes: [],
  channelKinds: [],
  ...overrides,
});

describe('setup suggestions from similar services', () => {
  const all = { policy: true, integrations: true, channels: true };

  it('suggests what most peers use, same tier first, with the source named', () => {
    const steps = serviceSetupSuggestions(all, [
      peer({ name: 'Search', policyName: 'Secondary', integrationTypes: ['DATADOG'] }),
      peer({ name: 'Ledger', policyName: 'Secondary', integrationTypes: ['DATADOG'] }),
      peer({
        name: 'Payments API',
        sameTier: true,
        policyName: 'Primary',
        integrationTypes: ['EVENTS_API_V2'],
        channelKinds: ['Slack'],
      }),
    ]);
    expect(steps).toEqual([
      { label: 'Use escalation policy "Primary" (used by Payments API)', section: 'escalation' },
      {
        label: 'Connect a "EVENTS_API_V2" alert source (used by Payments API)',
        section: 'integrations',
      },
      { label: 'Post incident updates to Slack (used by Payments API)', section: 'notifications' },
    ]);
  });

  it('counts peers when no tier matches and only covers the gaps', () => {
    const steps = serviceSetupSuggestions({ policy: true, integrations: false, channels: false }, [
      peer({ name: 'A', policyName: 'Ops' }),
      peer({ name: 'B', policyName: 'Ops' }),
      peer({ name: 'C', policyName: 'Other', integrationTypes: ['DATADOG'] }),
    ]);
    expect(steps).toEqual([
      { label: 'Use escalation policy "Ops" (used by A and 1 more)', section: 'escalation' },
    ]);
  });

  it('suggests nothing when no peer has the missing piece', () => {
    expect(serviceSetupSuggestions(all, [peer({})])).toEqual([]);
    expect(serviceSetupSuggestions(all, [])).toEqual([]);
  });
});

const at = (iso: string) => new Date(iso);
const incident = (
  created: string,
  ackMin: number | null,
  resolveMin: number | null,
  urgency: TuningIncident['urgency'] = 'HIGH'
): TuningIncident => {
  const createdAt = at(created);
  const plus = (m: number | null) =>
    m === null ? null : new Date(createdAt.getTime() + m * 60_000);
  return { urgency, createdAt, acknowledgedAt: plus(ackMin), resolvedAt: plus(resolveMin) };
};
const current = { targetAckMinutes: 15, targetResolveMinutes: 240, ackTimeoutMinutes: null };

describe('tuning from history', () => {
  it('rounds targets up to sensible values', () => {
    expect([3, 5, 7, 22, 45, 61, 200, 300, 1000, 1500].map(roundTarget)).toEqual([
      5, 5, 10, 30, 60, 120, 240, 480, 1440, 2880,
    ]);
  });

  it('says there is not enough history below five incidents', () => {
    const stats = serviceTuningStats(
      'Checkout',
      [incident('2026-11-02T10:00:00Z', 3, 30)],
      current
    );
    expect(serviceTuningFacts(stats)).toContain('Not enough history: 1 incident');
    expect(serviceTuningSteps(stats)).toEqual([]);
  });

  it('computes p75 per urgency, after-hours share and an ack timeout', () => {
    // Weekday office-hours incidents (Monday 2026-11-02), acked in 2..8 min, resolved in 20..100 min.
    const rows = [2, 4, 6, 8].map((ack, i) =>
      incident(`2026-11-02T1${i}:00:00Z`, ack, (i + 1) * 25)
    );
    rows.push(incident('2026-11-07T23:00:00Z', 5, 50, 'LOW')); // Saturday night
    const stats = serviceTuningStats('Checkout', rows, current);
    expect(stats.byUrgency).toEqual([
      { urgency: 'HIGH', count: 4, ackP75: 6, resolveP75: 75 },
      { urgency: 'LOW', count: 1, ackP75: null, resolveP75: null },
    ]);
    expect(stats.medianAck).toBe(5);
    expect(stats.outsideHoursPct).toBe(20);
    expect(serviceTuningSteps(stats)).toEqual([
      {
        label: 'High urgency SLA: acknowledge within 10 min, resolve within 2 h',
        section: 'response',
      },
      { label: 'Set the acknowledgement timeout to 120 minutes', section: 'lifecycle' },
    ]);
    const facts = serviceTuningFacts(stats);
    expect(facts).toContain('High urgency: 4 incidents, 75% acknowledged within 6 min');
    expect(facts).toContain('Low urgency: 1 incident, too few to set targets');
    expect(facts).toContain('20% opened outside business hours (UTC)');
  });

  it('counts unfinished incidents as slower than any finished one', () => {
    // 3 of 5 still unresolved: the 75th percentile was never reached, so no resolve target.
    const rows = [
      incident('2026-11-02T10:00:00Z', 2, 20),
      incident('2026-11-02T11:00:00Z', 4, 30),
      incident('2026-11-02T12:00:00Z', 6, null),
      incident('2026-11-02T13:00:00Z', 8, null),
      incident('2026-11-02T14:00:00Z', 5, null),
    ];
    const [high] = serviceTuningStats('Checkout', rows, current).byUrgency;
    expect(high.resolveP75).toBeNull();
    expect(high.ackP75).not.toBeNull();
    expect(serviceTuningFacts(serviceTuningStats('Checkout', rows, current))).toContain(
      'fewer than 75% resolved, so no resolve target'
    );
  });

  it('suggests support hours from where incidents fall, and skips an unchanged timeout', () => {
    const night = [0, 1, 2, 3, 4].map(i => incident(`2026-11-03T0${i}:00:00Z`, 10, 60));
    const steps = serviceTuningSteps(
      // Each incident goes 50 min quiet between acknowledgement and resolution, so 60 is already right.
      serviceTuningStats('Checkout', night, { ...current, ackTimeoutMinutes: 60 })
    );
    expect(steps.map(step => step.label)).toEqual([
      'High urgency SLA: acknowledge within 10 min, resolve within 1 h',
      'Keep support hours around the clock',
    ]);
  });

  it('sets the ack timeout from quiet stretches after acknowledgement, which notes break up', () => {
    // Acknowledged in 5 min, a note every 20 min, resolved after 2 h: never quiet longer than 20 min.
    const rows = [0, 1, 2, 3, 4].map(i => {
      const row = incident(`2026-11-02T1${i}:00:00Z`, 5, 125);
      const ack = row.acknowledgedAt!.getTime();
      return { ...row, noteTimes: [1, 2, 3, 4, 5].map(n => new Date(ack + n * 20 * 60_000)) };
    });
    const stats = serviceTuningStats('Checkout', rows, current);
    expect(stats.quietP90).toBe(20);
    expect(serviceTuningSteps(stats).map(step => step.label)).toContain(
      'Set the acknowledgement timeout to 30 minutes'
    );
    expect(serviceTuningFacts(stats)).toContain('never went more than 20 min without a note');
  });
});

describe('tuning business hours', () => {
  it('counts out-of-hours in the workspace time zone', () => {
    // 17:00 UTC on a Wednesday is 09:00 in Los Angeles: in hours there, in hours in UTC too.
    // 03:00 UTC on a Wednesday is 19:00 Tuesday in Los Angeles: out of hours there and in UTC.
    // 20:00 UTC on a Wednesday is 12:00 in Los Angeles: in hours there, out of hours in UTC.
    const at = (iso: string) => ({
      urgency: 'HIGH' as const,
      createdAt: new Date(iso),
      acknowledgedAt: null,
      resolvedAt: null,
    });
    const rows = [
      at('2026-12-02T17:00:00Z'),
      at('2026-12-02T03:00:00Z'),
      at('2026-12-02T20:00:00Z'),
    ];
    const current = { targetAckMinutes: 15, targetResolveMinutes: 240, ackTimeoutMinutes: null };
    expect(serviceTuningStats('S', rows, current, 'UTC').outsideHoursPct).toBe(67);
    expect(serviceTuningStats('S', rows, current, 'America/Los_Angeles').outsideHoursPct).toBe(33);
  });
});
