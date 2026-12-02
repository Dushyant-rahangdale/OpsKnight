import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('@/lib/event-outbox', () => ({ enqueueWarRoomSideEffects: vi.fn() }));
vi.mock('@/lib/incidents/engagement-reconciliation', () => ({
  reconcileIncidentEngagementAfterUrgencyChange: vi.fn(),
}));

import {
  applyIncidentUrgencyChange,
  updateIncidentUrgencyDomainCommand,
} from '@/lib/incidents/urgency-command';

function fakeTx(calls: string[]) {
  return {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      calls.push(strings.join('?').includes('FOR UPDATE') ? 'lock' : 'raw');
      return [];
    }),
    incident: {
      findUnique: vi.fn(async () => (calls.push('read'), { urgency: 'LOW' })),
      findUniqueOrThrow: vi.fn(async () => (calls.push('read'), { urgency: 'LOW' })),
      update: vi.fn(async () => calls.push('write')),
    },
  };
}

describe('urgency commands', () => {
  it('lock the incident row before reading the previous urgency', async () => {
    for (const run of [
      (tx: never) => applyIncidentUrgencyChange(tx, { incidentId: 'i1', urgency: 'HIGH' }),
      (tx: never) => updateIncidentUrgencyDomainCommand({ incidentId: 'i1', urgency: 'HIGH' }, tx),
    ]) {
      const calls: string[] = [];
      await run(fakeTx(calls) as never);
      expect(calls.slice(0, 3)).toEqual(['lock', 'read', 'write']);
    }
  });
});
