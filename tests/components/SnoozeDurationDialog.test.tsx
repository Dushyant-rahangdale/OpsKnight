import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const showToast = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/hooks/use-product-notification', () => ({ useToast: () => ({ showToast }) }));

import SnoozeDurationDialog, {
  formatSnoozeDuration,
} from '@/components/incident/detail/SnoozeDurationDialog';

describe('SnoozeDurationDialog', () => {
  beforeEach(() => showToast.mockClear());

  it('formats sub-hour and fractional durations', () => {
    expect(formatSnoozeDuration(15)).toBe('15 minutes');
    expect(formatSnoozeDuration(60)).toBe('1 hour');
    expect(formatSnoozeDuration(90)).toBe('1.5 hours');
  });

  it('snoozes for fractional custom hours', async () => {
    const onSnooze = vi.fn().mockResolvedValue(undefined);
    render(<SnoozeDurationDialog incidentId="i1" onClose={vi.fn()} onSnooze={onSnooze} />);
    fireEvent.click(screen.getByLabelText('Custom'));
    fireEvent.change(screen.getByPlaceholderText('Hours'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
    await waitFor(() => expect(onSnooze).toHaveBeenCalledWith('i1', 90, undefined));
    expect(showToast).toHaveBeenCalledWith('Incident snoozed for 1.5 hours', 'success');
  });

  it('rejects an empty custom duration instead of using the preset', async () => {
    const onSnooze = vi.fn();
    render(<SnoozeDurationDialog incidentId="i1" onClose={vi.fn()} onSnooze={onSnooze} />);
    fireEvent.click(screen.getByLabelText('Custom'));
    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Please enter a valid number of hours', 'error')
    );
    expect(onSnooze).not.toHaveBeenCalled();
  });
});
