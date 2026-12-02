import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { notify } from '@/lib/toast';
import MajorIncidentDialog from '@/components/incident/detail/MajorIncidentDialog';

vi.mock('@/lib/toast', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

describe('MajorIncidentDialog', () => {
  it('closes with a toast on success and never flips to the opposite action', async () => {
    const onOpenChange = vi.fn();
    const onSetMajor = vi.fn().mockResolvedValue({ ok: true, changed: true });
    const props = { open: true, onOpenChange, canTakeCommand: false, onSetMajor };
    const { rerender } = render(<MajorIncidentDialog {...props} isMajor={false} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Declare major incident' }));
    });
    // The refreshed page now says the incident is major while the dialog is still open.
    rerender(<MajorIncidentDialog {...props} isMajor />);

    expect(screen.queryByRole('button', { name: 'Stand down' })).toBeNull();
    expect(onSetMajor).toHaveBeenCalledTimes(1);
    expect(onSetMajor).toHaveBeenCalledWith({ major: true, takeCommand: false });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(notify.success).toHaveBeenCalledWith('Major incident declared');
  });

  it('says that standing down keeps priority and urgency', async () => {
    const onOpenChange = vi.fn();
    const onSetMajor = vi.fn().mockResolvedValue({ ok: true, changed: true });
    render(
      <MajorIncidentDialog
        open
        onOpenChange={onOpenChange}
        isMajor
        canTakeCommand={false}
        onSetMajor={onSetMajor}
      />
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stand down' }));
    });
    expect(onSetMajor).toHaveBeenCalledWith({ major: false });
    await waitFor(() =>
      expect(notify.success).toHaveBeenCalledWith(
        'Major incident stood down. Priority and urgency stay as they are.'
      )
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
