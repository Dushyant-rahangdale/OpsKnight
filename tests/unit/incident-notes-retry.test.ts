import { describe, expect, it, vi } from 'vitest';

const runSerializableTransaction = vi.fn();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db-utils', () => ({ runSerializableTransaction }));
vi.mock('@/lib/event-outbox', () => ({ enqueueWarRoomSideEffects: vi.fn() }));

describe('addIncidentNoteDomainCommand', () => {
  it('runs through the retrying serializable transaction helper', async () => {
    runSerializableTransaction.mockResolvedValue({ id: 'n1' });
    const { addIncidentNoteDomainCommand } = await import('@/lib/incidents/notes');
    await addIncidentNoteDomainCommand({ incidentId: 'i1', content: 'x', actor: { id: 'u1' } });
    expect(runSerializableTransaction).toHaveBeenCalledTimes(1);
  });
});
