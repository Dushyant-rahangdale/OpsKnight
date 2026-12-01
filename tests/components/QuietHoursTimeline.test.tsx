import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import QuietHoursTimeline from '@/components/settings/QuietHoursTimeline';

describe('QuietHoursTimeline', () => {
  it('shows no quiet time when start equals end, matching the delivery rules', () => {
    render(
      <QuietHoursTimeline
        startMinutes={600}
        endMinutes={600}
        enabled
        weekendAllDay={false}
        timeZone="UTC"
      />
    );
    expect(screen.getByText(/0\.0h Quiet \/ Day/)).toBeDefined();
  });

  it('still shows an overnight window wrapping past midnight', () => {
    render(
      <QuietHoursTimeline
        startMinutes={22 * 60}
        endMinutes={7 * 60}
        enabled
        weekendAllDay={false}
        timeZone="UTC"
      />
    );
    expect(screen.getByText(/9\.0h Quiet \/ Day/)).toBeDefined();
  });
});
