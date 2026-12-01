import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  txFindUnique: vi.fn(),
  applyLifecycle: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ __esModule: true, default: { $queryRaw: mocks.queryRaw } }));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: (callback: (tx: unknown) => unknown) =>
    callback({ incident: { findUnique: mocks.txFindUnique } }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/incidents/lifecycle', () => ({
  applyIncidentLifecycleCommand: mocks.applyLifecycle,
}));

import {
  ackTimeoutDueAt,
  processAckTimeouts,
  revertTimedOutAcknowledgement,
} from '@/lib/incidents/ack-timeout';

const ACKED = new Date('2026-11-30T10:00:00.000Z');
const minutesAfter = (minutes: number) => new Date(ACKED.getTime() + minutes * 60_000);

function incident(overrides: Record<string, unknown> = {}) {
  return {
    status: 'ACKNOWLEDGED',
    acknowledgedAt: ACKED,
    service: { ackTimeoutMinutes: 30 },
    notes: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.applyLifecycle.mockResolvedValue({ changed: true });
});

describe('ackTimeoutDueAt', () => {
  it('counts from the acknowledgement, or from a later note', () => {
    expect(
      ackTimeoutDueAt({ acknowledgedAt: ACKED, lastNoteAt: null, ackTimeoutMinutes: 30 })
    ).toEqual(minutesAfter(30));
    expect(
      ackTimeoutDueAt({
        acknowledgedAt: ACKED,
        lastNoteAt: minutesAfter(20),
        ackTimeoutMinutes: 30,
      })
    ).toEqual(minutesAfter(50));
    // A note from before the acknowledgement does not extend it.
    expect(
      ackTimeoutDueAt({
        acknowledgedAt: ACKED,
        lastNoteAt: minutesAfter(-5),
        ackTimeoutMinutes: 30,
      })
    ).toEqual(minutesAfter(30));
  });
});

describe('revertTimedOutAcknowledgement', () => {
  it('reverts a due acknowledgement through the lifecycle UNACKNOWLEDGE command', async () => {
    mocks.txFindUnique.mockResolvedValue(incident());

    await expect(revertTimedOutAcknowledgement('inc-1', minutesAfter(30))).resolves.toBe(
      'reverted'
    );
    expect(mocks.applyLifecycle).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        incidentId: 'inc-1',
        command: 'UNACKNOWLEDGE',
        source: 'SYSTEM',
        expectedStatus: 'ACKNOWLEDGED',
        eventMessage:
          'Acknowledgement timed out after 30 minutes with no activity; escalation resumed',
      })
    );
  });

  it('leaves it alone while a recent note keeps it alive', async () => {
    mocks.txFindUnique.mockResolvedValue(incident({ notes: [{ createdAt: minutesAfter(25) }] }));

    await expect(revertTimedOutAcknowledgement('inc-1', minutesAfter(40))).resolves.toBe('not_due');
    expect(mocks.applyLifecycle).not.toHaveBeenCalled();
  });

  it.each([
    ['snoozed', { status: 'SNOOZED' }],
    ['suppressed', { status: 'SUPPRESSED' }],
    ['resolved', { status: 'RESOLVED' }],
    ['turned off', { service: { ackTimeoutMinutes: null } }],
  ])('does nothing once the incident is %s', async (_label, overrides) => {
    mocks.txFindUnique.mockResolvedValue(incident(overrides));

    await expect(revertTimedOutAcknowledgement('inc-1', minutesAfter(90))).resolves.toBe('noop');
    expect(mocks.applyLifecycle).not.toHaveBeenCalled();
  });

  it('does nothing for a missing incident', async () => {
    mocks.txFindUnique.mockResolvedValue(null);
    await expect(revertTimedOutAcknowledgement('gone')).resolves.toBe('noop');
  });
});

describe('processAckTimeouts', () => {
  it('re-checks each bounded candidate and keeps going past a failure', async () => {
    mocks.queryRaw.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    mocks.txFindUnique
      .mockRejectedValueOnce(new Error('serialization failure'))
      .mockResolvedValueOnce(incident());

    await expect(processAckTimeouts(minutesAfter(31))).resolves.toEqual({
      checked: 2,
      reverted: 1,
    });
    const sql = (mocks.queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toMatch(/LIMIT \?/);
    expect(sql).toMatch(/i\.status = 'ACKNOWLEDGED'/);
  });
});
