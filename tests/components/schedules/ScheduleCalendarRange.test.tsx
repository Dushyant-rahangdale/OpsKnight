import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ScheduleCalendar from '@/components/ScheduleCalendar';

const DAY = 86_400_000;

describe('ScheduleCalendar loaded range', () => {
  it('stops month navigation at the edges of the computed shift window', () => {
    const now = Date.now();
    render(
      <ScheduleCalendar
        shifts={[]}
        timeZone="UTC"
        rangeStart={new Date(now - 35 * DAY)}
        rangeEnd={new Date(now + 95 * DAY)}
      />
    );
    const next = screen.getByRole('button', { name: 'Next month' }) as HTMLButtonElement;
    const prev = screen.getByRole('button', { name: 'Previous month' }) as HTMLButtonElement;

    let steps = 0;
    while (!next.disabled && steps < 12) {
      fireEvent.click(next);
      steps += 1;
    }
    expect(next.disabled).toBe(true);
    expect(steps).toBeGreaterThanOrEqual(2);
    expect(steps).toBeLessThanOrEqual(4);

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    fireEvent.click(prev);
    fireEvent.click(prev);
    expect(prev.disabled).toBe(true);
  });

  it('leaves navigation open when no range is given', () => {
    render(<ScheduleCalendar shifts={[]} timeZone="UTC" />);
    expect((screen.getByRole('button', { name: 'Next month' }) as HTMLButtonElement).disabled).toBe(
      false
    );
  });

  it('renders mobile agenda shifts and empty state for months with no shifts', () => {
    const now = new Date();
    const { rerender } = render(
      <ScheduleCalendar
        shifts={[
          {
            id: 'shift-1',
            start: now.toISOString(),
            end: new Date(now.getTime() + 3_600_000).toISOString(),
            label: 'Primary: Alex OnCall',
            layerId: 'l1',
            userId: 'u1',
            source: 'schedule',
            user: { name: 'Alex OnCall', avatarUrl: null, gender: null },
          },
        ]}
        timeZone="UTC"
      />
    );
    const agenda = screen.getByLabelText('On-call shifts agenda');
    expect(agenda.textContent).toContain('Alex OnCall');

    rerender(<ScheduleCalendar shifts={[]} timeZone="UTC" />);
    expect(screen.getByLabelText('On-call shifts agenda').textContent).toContain(
      'No scheduled shifts'
    );
  });
});
