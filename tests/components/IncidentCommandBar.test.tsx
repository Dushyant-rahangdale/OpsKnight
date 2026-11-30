import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ error: vi.fn(), preview: vi.fn(), escalate: vi.fn() }));
vi.mock('@/lib/toast', () => ({ notify: { error: mocks.error, success: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/app/(app)/incidents/snooze-actions', () => ({ snoozeIncidentWithDuration: vi.fn() }));
vi.mock('@/app/(app)/incidents/jira/actions', () => ({
  createJiraIssueFromIncident: vi.fn(),
  linkJiraIssueToIncident: vi.fn(),
  unlinkJiraIssueFromIncident: vi.fn(),
  syncIncidentJiraIssue: vi.fn(),
}));
vi.mock('@/components/incident/war-room/WarRoomLauncher', () => ({ WarRoomLauncher: () => null }));
vi.mock('@/components/incident/ResolveIncidentModal', () => ({ default: () => null }));
vi.mock('@/components/incident/detail/SnoozeDurationDialog', () => ({ default: () => null }));
vi.mock('@/components/incident/detail/IncidentTags', () => ({ default: () => null }));
vi.mock('@/components/incident/detail/StatusUpdateAction', () => ({ default: () => null }));
vi.mock('@/components/incident/detail/actions', () => ({
  previewIncidentEscalationDetail: mocks.preview,
  escalateIncidentDetail: mocks.escalate,
  listEscalationTargetOptions: vi
    .fn()
    .mockResolvedValue({ teams: [], schedules: [], policies: [] }),
}));

import IncidentCommandBar from '@/components/incident/detail/IncidentCommandBar';

const noop = vi.fn();

function renderBar(overrides: Partial<React.ComponentProps<typeof IncidentCommandBar>>) {
  return render(
    <IncidentCommandBar
      incidentId="inc-1"
      currentStatus="OPEN"
      canManage
      canAcknowledge
      snoozedUntil={null}
      onAcknowledge={noop}
      onUnacknowledge={noop}
      onUnsnooze={noop}
      onSuppress={noop}
      onUnsuppress={noop}
      resolvingIncident={{} as never}
      postmortemHref="/postmortems/inc-1"
      postmortemExists={false}
      jiraCapability={{} as never}
      {...overrides}
    />
  );
}

beforeEach(() => mocks.error.mockReset());

it('shows a toast instead of throwing when acknowledging fails', async () => {
  const onAcknowledge = vi.fn().mockRejectedValue(new Error('Transition conflict'));
  renderBar({ onAcknowledge });

  fireEvent.click(screen.getAllByRole('button', { name: /^Acknowledge$/ })[0]);

  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1));
  expect(onAcknowledge).toHaveBeenCalledTimes(1);
});

it('shows a toast instead of throwing when Suppress from the overflow menu fails', async () => {
  const onSuppress = vi.fn().mockRejectedValue(new Error('Transition conflict'));
  renderBar({ onSuppress });

  // Radix opens its menu on pointerdown, not click.
  fireEvent.pointerDown(screen.getAllByRole('button', { name: 'More incident actions' })[0], {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: /Suppress/ }));

  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1));
  expect(onSuppress).toHaveBeenCalledTimes(1);
});

it('offers Reopen on a resolved incident (desktop bar and phone bottom bar) and sends the reason', async () => {
  const onReopen = vi.fn().mockResolvedValue({ changed: true });
  renderBar({
    currentStatus: 'RESOLVED',
    onReopen,
    resolvingIncident: { id: 'inc-1', title: 'Checkout errors', service: { name: 'Payments' } },
    reopenAssignees: { users: [], teams: [] },
  });

  const buttons = screen.getAllByRole('button', { name: /Reopen/ });
  expect(buttons).toHaveLength(2);
  fireEvent.click(buttons[0]);
  fireEvent.change(await screen.findByLabelText(/Reason/), {
    target: { value: '  Errors are back  ' },
  });
  fireEvent.click(screen.getByRole('button', { name: /Reopen Incident/ }));

  await waitFor(() => expect(onReopen).toHaveBeenCalledWith({ reason: 'Errors are back' }));
});

it('hides Reopen from people who may not manage the incident', () => {
  renderBar({
    currentStatus: 'RESOLVED',
    canManage: false,
    canAcknowledge: true,
    onReopen: vi.fn(),
  });

  expect(screen.queryByRole('button', { name: /Reopen/ })).toBeNull();
});

it.each(['OPEN', 'ACKNOWLEDGED'] as const)(
  'offers Escalate on a %s incident (desktop bar and phone bottom bar)',
  currentStatus => {
    renderBar({ currentStatus, canEscalate: true });
    expect(screen.getAllByRole('button', { name: /^Escalate$/ })).toHaveLength(2);
  }
);

it.each(['RESOLVED', 'SNOOZED', 'SUPPRESSED'] as const)(
  'hides Escalate on a %s incident',
  currentStatus => {
    renderBar({ currentStatus, canEscalate: true });
    expect(screen.queryByRole('button', { name: /^Escalate$/ })).toBeNull();
  }
);

it('hides Escalate from people who may not escalate', () => {
  renderBar({ currentStatus: 'OPEN' });
  expect(screen.queryByRole('button', { name: /^Escalate$/ })).toBeNull();
});

const preview = {
  incidentId: 'inc-1',
  target: { type: 'NEXT_LEVEL' },
  eligible: true,
  reason: null,
  targetName: null,
  stepLabel: 'Level 2 of 3 (Payments primary)',
  delayMinutes: null,
  willUnacknowledge: true,
  recipients: [{ userId: 'u1', name: 'Ada', channels: ['EMAIL'], deferredChannels: ['SMS'] }],
  unreachable: [{ userId: 'u2', name: 'Bob' }],
};

it('previews the next level and escalates with a request key', async () => {
  mocks.preview.mockResolvedValue(preview);
  mocks.escalate.mockResolvedValue({ requested: true, escalated: true, message: 'Escalated' });
  renderBar({ currentStatus: 'ACKNOWLEDGED', canEscalate: true });

  fireEvent.click(screen.getAllByRole('button', { name: /^Escalate$/ })[0]);

  expect(await screen.findByText('Level 2 of 3 (Payments primary)')).toBeTruthy();
  expect(screen.getByText(/acknowledgement is withdrawn/)).toBeTruthy();
  expect(screen.getByText(/held by quiet hours: SMS/)).toBeTruthy();
  expect(screen.getByText(/reached: Bob/)).toBeTruthy();
  expect(mocks.preview).toHaveBeenCalledWith('inc-1', { type: 'NEXT_LEVEL' });

  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /^Escalate$/ }));
  await waitFor(() =>
    expect(mocks.escalate).toHaveBeenCalledWith('inc-1', { type: 'NEXT_LEVEL' }, expect.any(String))
  );
});

it('blocks confirming when the preview says nobody would be paged', async () => {
  mocks.preview.mockResolvedValue({ ...preview, eligible: false, reason: 'No next level.' });
  renderBar({ currentStatus: 'OPEN', canEscalate: true });

  fireEvent.click(screen.getAllByRole('button', { name: /^Escalate$/ })[0]);

  expect(await screen.findByText('No next level.')).toBeTruthy();
  const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: /^Escalate$/ });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
});
