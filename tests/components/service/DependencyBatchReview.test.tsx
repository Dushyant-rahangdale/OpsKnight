import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { action, toast } = vi.hoisted(() => ({
  action: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@/app/(app)/services/[id]/intelligence/actions', () => ({
  reviewServiceDependenciesAction: (...args: unknown[]) => action(...args),
}));
vi.mock('@/lib/toast', () => ({ notify: toast }));

import DependencyBatchReview from '@/components/service/intelligence/DependencyBatchReview';

beforeEach(() => {
  action.mockReset();
  for (const fn of Object.values(toast)) fn.mockReset();
});

describe('DependencyBatchReview', () => {
  it('sends every listed id with the decision and reports success', async () => {
    action.mockResolvedValue({ ok: true, message: '2 suggestions approved.' });
    render(<DependencyBatchReview serviceId="s1" dependencyIds={['d1', 'd2']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve all 2 suggested dependencies' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 suggestions approved.'));
    const form = action.mock.calls[0][1] as FormData;
    expect(form.get('serviceId')).toBe('s1');
    expect(form.get('decision')).toBe('APPROVE');
    expect(form.getAll('dependencyId')).toEqual(['d1', 'd2']);
  });

  it('warns when some were skipped, and reports a failed request', async () => {
    action.mockResolvedValueOnce({
      ok: true,
      message: '1 suggestion approved. 1 skipped. That dependency would create a cycle.',
    });
    render(<DependencyBatchReview serviceId="s1" dependencyIds={['d1', 'd2']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve all 2 suggested dependencies' }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    action.mockRejectedValueOnce(new Error('network'));
    fireEvent.click(screen.getByRole('button', { name: 'Reject all 2 suggested dependencies' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});
