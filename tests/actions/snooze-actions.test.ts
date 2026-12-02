import { describe, expect, it, vi } from 'vitest';
import { revalidatePath } from 'next/cache';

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

  it('passes the shown status as a compare-and-set and refreshes the mobile page', async () => {
    execute.mockClear();
    await snoozeIncidentWithDuration('inc-2', 60, undefined, 'OPEN');
    expect(execute.mock.calls[0][0]).toMatchObject({ command: 'SNOOZE', expectedStatus: 'OPEN' });
    expect(revalidatePath).toHaveBeenCalledWith('/m/incidents/inc-2');
  });
});
