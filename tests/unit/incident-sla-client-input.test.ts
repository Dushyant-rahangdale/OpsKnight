import { describe, expect, it } from 'vitest';
import { normalizeIncidentSlaInput } from '@/hooks/useIncidentSlaState';
import { projectIncidentSlaState } from '@/lib/incident-sla/state';

describe('normalizeIncidentSlaInput', () => {
  it('converts a JSON-serialized slaFirstAcknowledgedAt into a Date', () => {
    const input = normalizeIncidentSlaInput({
      status: 'ACKNOWLEDGED',
      createdAt: '2026-09-08T00:00:00.000Z',
      acknowledgedAt: '2026-09-08T00:05:00.000Z',
      slaFirstAcknowledgedAt: '2026-09-08T00:04:00.000Z',
      slaAckTargetMs: 15 * 60_000,
      slaResolveTargetMs: 120 * 60_000,
      slaTargetSource: 'SERVICE_DEFAULT',
      slaTargetCapturedAt: '2026-09-08T00:00:00.000Z',
    });
    expect(input.slaFirstAcknowledgedAt).toEqual(new Date('2026-09-08T00:04:00.000Z'));
    expect(
      projectIncidentSlaState(input, { now: new Date('2026-09-08T00:10:00.000Z') }).valid
    ).toBe(true);
  });
});
