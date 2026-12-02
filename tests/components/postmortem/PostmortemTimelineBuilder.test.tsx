import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/contexts/TimezoneContext', () => ({
  useTimezone: () => ({ userTimeZone: 'Asia/Kolkata' }),
}));

import PostmortemTimelineBuilder from '@/components/postmortem/PostmortemTimelineBuilder';

describe('PostmortemTimelineBuilder times', () => {
  const setup = () => {
    const onChange = vi.fn();
    const { container } = render(<PostmortemTimelineBuilder events={[]} onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText(/Incident detected by monitoring/), {
      target: { value: 'Detected' },
    });
    const time = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    return { onChange, time };
  };

  it("reads an entered time in the user's preferred zone, not the browser's", () => {
    const { onChange, time } = setup();
    fireEvent.change(time, { target: { value: '2026-01-01T10:00' } });
    fireEvent.click(screen.getByRole('button', { name: /add event/i }));

    expect(onChange.mock.calls[0][0][0].timestamp).toBe('2026-01-01T04:30:00.000Z');
  });

  it('does not save an unparseable time as now', () => {
    const { onChange, time } = setup();
    fireEvent.change(time, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /add event/i }));

    expect(onChange).not.toHaveBeenCalled();
  });
});
