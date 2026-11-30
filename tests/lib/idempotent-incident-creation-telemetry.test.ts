import { describe, expect, it, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  replayed: false,
  record: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: (fn: (tx: unknown) => unknown) => fn({}),
}));
vi.mock('@/lib/idempotency', () => ({
  executeIdempotentOperation: async (_tx: unknown, op: { execute: () => Promise<unknown> }) => ({
    value: await op.execute(),
    replayed: mocks.replayed,
  }),
}));
vi.mock('@/lib/incidents/creation', () => ({
  applyIncidentCreation: async () => ({
    id: 'inc1',
    outcome: 'CREATED',
    telemetry: { prioritySource: 'POLICY', urgencySource: 'SERVICE' },
  }),
  recordIncidentCreationTelemetry: (...args: unknown[]) => mocks.record(...args),
}));
vi.mock('@/lib/incidents/lifecycle', () => ({}));

import { executeIdempotentIncidentCreation } from '@/lib/incidents/idempotent-commands';

describe('executeIdempotentIncidentCreation telemetry', () => {
  beforeEach(() => mocks.record.mockClear());

  it('records classification telemetry for every channel that creates through it', async () => {
    mocks.replayed = false;
    await executeIdempotentIncidentCreation({} as never);
    expect(mocks.record).toHaveBeenCalledWith({
      prioritySource: 'POLICY',
      urgencySource: 'SERVICE',
    });
  });

  it('does not record a replayed creation twice', async () => {
    mocks.replayed = true;
    await executeIdempotentIncidentCreation({} as never);
    expect(mocks.record).not.toHaveBeenCalled();
  });
});
