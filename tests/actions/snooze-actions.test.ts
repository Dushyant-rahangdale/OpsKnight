import { describe, expect, it, vi } from 'vitest';

const execute = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/rbac', () => ({
  assertResponderOrAbove: vi.fn(),
  getCurrentUser: vi.fn().mockResolvedValue({ id: 'u1', name: 'Asha', timeZone: 'Asia/Kolkata' }),
}));
vi.mock('@/lib/incidents/lifecycle', () => ({
  executeIncidentLifecycleCommand: (...args: unknown[]) => execute(...args),
}));

import { snoozeIncidentWithDuration } from '@/app/(app)/incidents/snooze-actions';

describe('snoozeIncidentWithDuration', () => {
  it('labels the stored snooze time with the actor time zone', async () => {
    await snoozeIncidentWithDuration('inc-1', 60);
    const { eventMessage } = execute.mock.calls[0][0] as { eventMessage: string };
    // The text is immutable and read by people in other zones, so it must name its zone.
    expect(eventMessage).toMatch(/GMT\+5:30|IST/);
  });
});
