import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('@/lib/toast', () => ({
  notify: { success: mocks.success, info: mocks.info, error: mocks.error },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import MajorIncidentDialog from '@/components/incident/detail/MajorIncidentDialog';

it('confirms after the page refresh, closing the dialog with the toast', async () => {
  const onOpenChange = vi.fn();
  const onSetMajor = vi.fn().mockResolvedValue({ ok: true, changed: true });
  render(
    <MajorIncidentDialog
      open
      onOpenChange={onOpenChange}
      isMajor={false}
      canTakeCommand={false}
      onSetMajor={onSetMajor}
    />
  );

  fireEvent.click(screen.getByRole('button', { name: /declare/i }));

  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith('Major incident declared'));
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(mocks.refresh.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.success.mock.invocationCallOrder[0]
  );
});
