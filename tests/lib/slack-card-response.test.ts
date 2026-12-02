import { describe, expect, it, vi } from 'vitest';

const callSlackApi = vi.hoisted(() => vi.fn().mockResolvedValue({ ok: true }));
vi.mock('@/lib/slack/api', () => ({ callSlackApi }));
vi.mock('@/lib/slack', () => ({
  getSlackInstall: vi.fn().mockResolvedValue({ token: 'xoxb', scopes: [], workspaceId: 'T1' }),
}));
vi.mock('@/lib/slack/live-card', () => ({
  loadSlackCardIncident: vi.fn().mockResolvedValue({
    acknowledger: null,
    incident: { id: 'inc-1', title: 'Down', status: 'OPEN', urgency: 'HIGH', serviceName: 'api' },
  }),
}));
vi.mock('@/lib/env-validation', () => ({ getBaseUrl: () => 'https://ops.example.com' }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));

import { refreshedIncidentCardResponse } from '@/lib/slack/card-response';

const card = { blocks: [{ type: 'header', block_id: 'opsknight_incident_card' }] };

describe('refreshedIncidentCardResponse', () => {
  it("posts the clicker's confirmation in the card's thread when there is one", async () => {
    const input = {
      incidentId: 'inc-1',
      serviceId: 'svc-1',
      message: card,
      channelId: 'C1',
      slackUserId: 'U1',
      confirmation: 'Escalated',
    };
    await refreshedIncidentCardResponse({ ...input, threadTs: '1.0' });
    expect(callSlackApi).toHaveBeenLastCalledWith('chat.postEphemeral', 'xoxb', {
      channel: 'C1',
      user: 'U1',
      thread_ts: '1.0',
      text: 'Escalated',
    });

    await refreshedIncidentCardResponse(input);
    expect(callSlackApi.mock.lastCall?.[2]).not.toHaveProperty('thread_ts');
  });
});
