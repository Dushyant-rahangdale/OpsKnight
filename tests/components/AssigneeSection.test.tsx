import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const reassign = vi.fn();
const refresh = vi.fn();
const showToast = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('@/hooks/use-product-notification', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/app/(app)/incidents/actions', () => ({
  reassignIncidentFromPicker: (...args: unknown[]) => reassign(...args),
}));

import AssigneeSection from '@/components/incident/AssigneeSection';

describe('AssigneeSection', () => {
  it('ignores a second pick while the first reassignment is in flight', async () => {
    let finish: () => void = () => {};
    reassign.mockImplementation(
      () => new Promise(resolve => (finish = () => resolve({ ok: true })))
    );
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    Element.prototype.scrollIntoView ??= () => {};

    render(
      <AssigneeSection
        assignee={null}
        team={null}
        assigneeId={null}
        teamId={null}
        users={[{ id: 'u1', name: 'Asha', email: 'a@x.io' }]}
        teams={[]}
        incidentId="inc-1"
        canManage
      />
    );
    fireEvent.click(screen.getByRole('button'));
    const option = await screen.findByText('Asha');
    fireEvent.click(option);
    fireEvent.click(option);
    await waitFor(() => expect(reassign).toHaveBeenCalledTimes(1));
    finish();
  });

  it('refreshes to the current owner after an owner conflict', async () => {
    refresh.mockClear();
    reassign.mockResolvedValue({
      ok: false,
      error: 'Someone else changed the owner of this incident. Refresh and try again.',
      code: 'INCIDENT_STATE_CONFLICT',
    });
    render(
      <AssigneeSection
        assignee={null}
        team={null}
        assigneeId={null}
        teamId={null}
        users={[{ id: 'u1', name: 'Asha', email: 'a@x.io' }]}
        teams={[]}
        incidentId="inc-1"
        canManage
      />
    );
    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(await screen.findByText('Asha'));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(showToast).toHaveBeenCalledWith(
      'Someone else changed the owner of this incident. The page now shows the current owner.',
      'error'
    );
    expect(screen.queryByText('Asha')).toBeNull();
  });
});
