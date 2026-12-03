import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ServiceNotificationSettings from '@/components/service/ServiceNotificationSettings';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/services/svc-1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/app/(app)/services/actions', () => ({
  updateServiceNotificationSettings: vi.fn(),
}));
vi.mock('@/lib/toast', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

const slackIntegration = {
  id: 'slack-1',
  workspaceName: 'Acme',
  workspaceId: 'T000',
  enabled: true,
};

const base = {
  serviceId: 'svc-1',
  revision: 7,
  serviceNotificationChannels: ['SLACK'],
  slackChannel: null,
  slackWebhookConfigured: false,
  slackIntegration,
  serviceNotifyOnTriggered: true,
  serviceNotifyOnAck: true,
  serviceNotifyOnResolved: true,
  serviceNotifyOnSlaBreach: false,
};

describe('ServiceNotificationSettings', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ channels: [], destinations: [] })))
    );
  });

  it('shows a configured Slack webhook as configured and never puts the URL in the form', () => {
    const { container } = render(<ServiceNotificationSettings {...base} slackWebhookConfigured />);

    const field = container.querySelector<HTMLInputElement>('input[name="slackWebhookUrl"]');
    expect(field).not.toBeNull();
    expect(field!.value).toBe('');
    expect(field!.placeholder).toMatch(/Configured/);
    expect(screen.getByText('Configured')).toBeInTheDocument();
    expect(container.querySelector('input[name="clearSlackWebhookUrl"]')).not.toBeNull();
  });

  it('offers no remove box when no webhook is stored', () => {
    const { container } = render(<ServiceNotificationSettings {...base} />);
    expect(container.querySelector('input[name="clearSlackWebhookUrl"]')).toBeNull();
  });

  it('warns about stored channels that never send and leaves them out of the saved list', () => {
    const { container } = render(
      <ServiceNotificationSettings
        {...base}
        serviceNotificationChannels={['SLACK', 'EMAIL', 'SMS']}
      />
    );

    expect(screen.getByText('Some stored channels are never sent')).toBeInTheDocument();
    expect(screen.getByText(/EMAIL, SMS/)).toBeInTheDocument();
    const submitted = container.querySelector<HTMLInputElement>(
      'input[name="serviceNotificationChannelsJson"]'
    );
    expect(JSON.parse(submitted!.value)).toEqual(['SLACK']);
  });

  it('submits the revision it was loaded with', () => {
    const { container } = render(<ServiceNotificationSettings {...base} />);
    const hidden = container.querySelector<HTMLInputElement>('input[name="expectedRevision"]');
    expect(hidden?.value).toBe('7');
  });

  it('adopts the new revision after an immediate link or unlink, so its own change is not a conflict', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ data: { destinations: [], destination: null, serviceRevision: 9 } })
          )
      )
    );
    const { container } = render(<ServiceNotificationSettings {...base} />);

    await waitFor(() =>
      expect(
        container.querySelector<HTMLInputElement>('input[name="expectedRevision"]')?.value
      ).toBe('9')
    );
  });

  it('reports a failed Teams unlink instead of claiming success', async () => {
    const dest = {
      id: 'd1',
      teamId: 't1',
      channelId: 'c1',
      teamName: 'Ops',
      channelName: 'alerts',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'DELETE'
          ? new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
          : new Response(JSON.stringify({ data: { destinations: [dest], teams: [] } }))
      )
    );
    render(
      <ServiceNotificationSettings {...base} serviceNotificationChannels={['MICROSOFT_TEAMS']} />
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Unlink alerts' }));

    expect(await screen.findByText('Forbidden')).toBeInTheDocument();
    expect(screen.queryByText('Teams channel unlinked.')).toBeNull();
  });

  it('blocks saving Slack with no channel or webhook, until a webhook URL is typed', async () => {
    const { container } = render(<ServiceNotificationSettings {...base} />);
    const guard = container.querySelector<HTMLInputElement>(
      'input[aria-label="Slack channel"][required]'
    );
    expect(guard).not.toBeNull();
    expect(guard!.checkValidity()).toBe(false);

    const webhook = container.querySelector<HTMLInputElement>('input[name="slackWebhookUrl"]')!;
    fireEvent.input(webhook, { target: { value: 'https://hooks.slack.com/services/T/B/x' } });

    await waitFor(() =>
      expect(container.querySelector('input[aria-label="Slack channel"][required]')).toBeNull()
    );
  });

  it('does not seed the channel picker with the channel that is already linked', async () => {
    const linked = { id: 'C0BTYNM54KB', name: 'all-opsknight', isMember: true, isPrivate: false };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              channels: [linked],
              destinations: [
                {
                  id: 'd1',
                  channelId: linked.id,
                  channelName: linked.name,
                  isPrivate: false,
                  enabled: true,
                },
              ],
            })
          )
      )
    );
    render(<ServiceNotificationSettings {...base} slackChannel="all-opsknight" />);

    const trigger = await screen.findByRole('combobox', { name: /channel/i });
    await waitFor(() => expect(trigger).toHaveTextContent('Choose a channel'));
    expect(trigger).not.toHaveTextContent('already linked');
  });
});
