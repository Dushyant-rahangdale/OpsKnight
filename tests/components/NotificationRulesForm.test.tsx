import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notify } from '@/lib/toast';
import NotificationRulesForm, {
  ruleDelayError,
  sortRuleSteps,
} from '@/components/settings/NotificationRulesForm';

const save = vi.hoisted(() => vi.fn());
vi.mock('@/app/(app)/settings/actions', () => ({ saveMyNotificationRules: save }));
vi.mock('@/lib/toast', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

function view(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'u1',
    revision: 3,
    high: [
      { channel: 'EMAIL' as const, delayMinutes: 5 },
      { channel: 'SMS' as const, delayMinutes: 1 },
    ],
    low: [],
    availableChannels: ['EMAIL' as const, 'SMS' as const],
    recommended: { high: [{ channel: 'SMS' as const, delayMinutes: 0 }], low: [] },
    highUrgencyPhoneGap: false,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  save.mockResolvedValue({});
});

describe('notification rule delays', () => {
  it('explains invalid delays instead of clamping them', () => {
    expect(ruleDelayError(0)).toBeNull();
    expect(ruleDelayError(60)).toBeNull();
    expect(ruleDelayError(99)).toMatch(/longest delay is 60/);
    expect(ruleDelayError(-5)).toMatch(/negative/);
    expect(ruleDelayError(Number.NaN)).toMatch(/Enter a delay/);
    expect(ruleDelayError(1.5)).toMatch(/whole minutes/);
  });

  it('shows the error inline, keeps the typed value and blocks saving', () => {
    render(<NotificationRulesForm view={view()} />);
    const [first] = screen.getAllByLabelText('Delay in minutes');
    fireEvent.change(first, { target: { value: '99' } });
    expect((first as HTMLInputElement).value).toBe('99');
    expect(screen.getByText('The longest delay is 60 minutes.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save rules' })).toHaveProperty('disabled', true);
    fireEvent.change(first, { target: { value: '-5' } });
    expect(screen.getByText('A delay cannot be negative.')).toBeTruthy();
  });

  it('sorts steps by delay on save and says so', async () => {
    expect(sortRuleSteps(view().high).reordered).toBe(true);
    render(<NotificationRulesForm view={view()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    });
    expect(save).toHaveBeenCalledWith(
      {
        high: [
          { channel: 'SMS', delayMinutes: 1 },
          { channel: 'EMAIL', delayMinutes: 5 },
        ],
        low: [],
      },
      3
    );
    expect(notify.success).toHaveBeenCalledWith(
      'Notification rules saved. Steps were sorted by delay, the order they run in.'
    );
  });

  it('with no channel enabled, points to contact methods instead of a dead button', () => {
    render(<NotificationRulesForm view={view({ high: [], availableChannels: [] })} />);
    expect(screen.queryByRole('button', { name: /Add step/ })).toBeNull();
    expect(
      screen.getAllByRole('link', { name: 'Enable a contact method' })[0].getAttribute('href')
    ).toBe('#notification-channels');
    expect(screen.getByRole('button', { name: 'Use recommended' })).toHaveProperty(
      'disabled',
      true
    );
  });
});
