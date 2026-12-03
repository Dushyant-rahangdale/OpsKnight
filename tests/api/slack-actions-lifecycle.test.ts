import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleSlackActionRequest } from '@/app/api/slack/actions/route';
import prisma from '@/lib/prisma';
import {
  chatOpsLifecycleErrorMessage,
  executeChatOpsLifecycleCommand,
  executeChatOpsAssignment,
  executeChatOpsMajor,
  executeChatOpsReopen,
} from '@/lib/incidents/chatops-lifecycle';
import { refreshedIncidentCardResponse } from '@/lib/slack/card-response';

const { runSerializableTransaction, enqueueIncidentUpdateSideEffects } = vi.hoisted(() => ({
  runSerializableTransaction: vi.fn(),
  enqueueIncidentUpdateSideEffects: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    incident: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
    incidentEvent: {
      create: vi.fn(),
    },
    user: {
      findFirst: vi.fn(),
    },
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('@/lib/slack', () => ({
  getSlackBotToken: vi.fn().mockResolvedValue('xoxb-test-token'),
}));

vi.mock('@/lib/slack-signature', () => ({
  verifySlackSignature: vi.fn(),
  toSlackResponseUrl: vi.fn(),
}));

vi.mock('@/lib/incidents/chatops-lifecycle', () => ({
  executeChatOpsLifecycleCommand: vi.fn(),
  executeChatOpsAssignment: vi.fn().mockResolvedValue({ changed: true }),
  executeChatOpsReopen: vi.fn(),
  executeChatOpsMajor: vi.fn(),
  chatOpsLifecycleErrorMessage: vi.fn(error =>
    error instanceof Error ? error.message : 'Unable to update incident.'
  ),
}));

vi.mock('@/lib/db-utils', () => ({ runSerializableTransaction }));
vi.mock('@/lib/slack/card-response', () => ({ refreshedIncidentCardResponse: vi.fn() }));
vi.mock('@/lib/event-outbox', () => ({ enqueueIncidentUpdateSideEffects }));

vi.mock('@/lib/chatops/war-room', () => ({
  updateWarRoomTopic: vi.fn().mockResolvedValue(undefined),
  slackApiCall: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock('@/lib/escalation', () => ({
  executeEscalation: vi.fn().mockResolvedValue({ escalated: true }),
}));

describe('Slack interactive lifecycle actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        json: async () => ({
          ok: true,
          user: { team_id: 'T123', profile: { email: 'alice@test.com', real_name: 'Alice' } },
        }),
      })
    );
    vi.mocked(prisma.incident.findUnique).mockResolvedValue({
      id: 'inc-1',
      serviceId: 'svc-1',
      slackChannelId: 'C123',
      slackWorkspaceId: 'T123',
      service: { slackWorkspaceId: 'T123', slackIntegration: null },
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any
    vi.mocked(prisma.user.findFirst).mockResolvedValue({
      id: 'user-1',
      name: 'Alice',
    } as any); // eslint-disable-line @typescript-eslint/no-explicit-any
    vi.mocked(executeChatOpsLifecycleCommand).mockImplementation(async input => ({
      incidentId: input.incidentId,
      command: input.command,
      source: 'CHATOPS',
      previousStatus: 'OPEN',
      status:
        input.command === 'ACKNOWLEDGE'
          ? 'ACKNOWLEDGED'
          : input.command === 'RESOLVE'
            ? 'RESOLVED'
            : 'SNOOZED',
      changed: true,
    }));
    runSerializableTransaction.mockImplementation(operation => operation(prisma));
    enqueueIncidentUpdateSideEffects.mockResolvedValue(undefined);
    vi.mocked(executeChatOpsAssignment).mockResolvedValue({ changed: true });
  });

  function payload(action: string, extra: Record<string, unknown> = {}) {
    return {
      type: 'block_actions',
      actions: [{ value: JSON.stringify({ action, incidentId: 'inc-1', ...extra }) }],
      user: { id: 'U123', name: 'alice' },
      team: { id: 'T123' },
    };
  }

  it('never maps a Slack user from another workspace, or a guest, to an OpsKnight account', async () => {
    for (const user of [
      { team_id: 'T999', profile: { email: 'alice@test.com' } },
      { team_id: 'T123', is_restricted: true, profile: { email: 'alice@test.com' } },
      { team_id: 'T123', profile: { email: 'alice@test.com', is_email_confirmed: false } },
    ]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ ok: true, user }) }));
      vi.mocked(prisma.user.findFirst).mockClear();
      const body = await (await handleSlackActionRequest(payload('ack'))).json();
      expect(body.text).toContain('not linked');
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(executeChatOpsLifecycleCommand).not.toHaveBeenCalled();
    }
  });

  it('routes acknowledge through the lifecycle adapter without a duplicate timeline write', async () => {
    const response = await handleSlackActionRequest(payload('ack'));
    const body = await response.json();

    expect(body.text).toContain('acknowledged');
    expect(executeChatOpsLifecycleCommand).toHaveBeenCalledWith({
      incidentId: 'inc-1',
      command: 'ACKNOWLEDGE',
      actor: { id: 'user-1', name: 'Alice' },
      eventMessage: 'Acknowledged via Slack button by Alice',
    });
    expect(prisma.incidentEvent.create).not.toHaveBeenCalled();
  });

  it('keeps an idempotent lifecycle retry side-effect free at the adapter', async () => {
    vi.mocked(executeChatOpsLifecycleCommand).mockResolvedValue({
      incidentId: 'inc-1',
      command: 'ACKNOWLEDGE',
      source: 'CHATOPS',
      previousStatus: 'ACKNOWLEDGED',
      status: 'ACKNOWLEDGED',
      changed: false,
    });

    const response = await handleSlackActionRequest(payload('ack'));
    const body = await response.json();

    expect(body.text).toContain('already acknowledged');
    expect(prisma.incidentEvent.create).not.toHaveBeenCalled();
  });

  it('routes resolve through the lifecycle adapter without post-commit lifecycle work', async () => {
    const response = await handleSlackActionRequest(payload('resolve'));
    const body = await response.json();

    expect(body.text).toContain('resolved');
    expect(executeChatOpsLifecycleCommand).toHaveBeenCalledWith({
      incidentId: 'inc-1',
      command: 'RESOLVE',
      actor: { id: 'user-1', name: 'Alice' },
      eventMessage: 'Resolved via Slack button by Alice',
    });
    expect(prisma.incidentEvent.create).not.toHaveBeenCalled();
  });

  it('reopens a resolved card through the ChatOps reopen command and says so', async () => {
    vi.mocked(executeChatOpsReopen).mockResolvedValue({
      incidentId: 'inc-1',
      command: 'REOPEN',
      source: 'CHATOPS',
      previousStatus: 'RESOLVED',
      status: 'OPEN',
      changed: true,
      assignment: null,
    });

    const body = await (await handleSlackActionRequest(payload('reopen'))).json();

    expect(body.text).toContain('reopened by <@U123>');
    expect(executeChatOpsReopen).toHaveBeenCalledWith({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      provider: 'SLACK',
      eventMessage: 'Reopened via Slack button by Alice',
    });
  });

  it('passes the Reopen modal reason to the reopen command and its timeline entry', async () => {
    vi.mocked(executeChatOpsReopen).mockResolvedValue({
      incidentId: 'inc-1',
      command: 'REOPEN',
      source: 'CHATOPS',
      previousStatus: 'RESOLVED',
      status: 'OPEN',
      changed: true,
      assignment: null,
    });

    await handleSlackActionRequest(payload('reopen', { reason: '  fix regressed  ' }));

    expect(executeChatOpsReopen).toHaveBeenCalledWith({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      reason: 'fix regressed',
      provider: 'SLACK',
      eventMessage: 'Reopened via Slack button by Alice: fix regressed',
    });
  });

  it('declares and stands down a major incident through the ChatOps major command', async () => {
    vi.mocked(executeChatOpsMajor).mockResolvedValue({ changed: true } as never);
    const declared = await (await handleSlackActionRequest(payload('declare_major'))).json();
    expect(declared.text).toContain('Major incident declared by <@U123>');
    expect(executeChatOpsMajor).toHaveBeenCalledWith({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      major: true,
      provider: 'SLACK',
    });

    vi.mocked(executeChatOpsMajor).mockResolvedValue({ changed: false } as never);
    const again = await (await handleSlackActionRequest(payload('stand_down_major'))).json();
    expect(again).toMatchObject({ response_type: 'ephemeral', replace_original: false });
    expect(vi.mocked(executeChatOpsMajor).mock.calls[1][0]).toMatchObject({ major: false });

    vi.mocked(executeChatOpsMajor).mockRejectedValue(new Error('You do not have permission.'));
    const denied = await (await handleSlackActionRequest(payload('declare_major'))).json();
    expect(denied.text).toContain('You do not have permission.');
  });

  it('confirms to the clicker inside the thread when the card is a thread reply', async () => {
    vi.mocked(refreshedIncidentCardResponse).mockResolvedValue({ replace_original: true });
    const card = { blocks: [{ type: 'header', block_id: 'opsknight_incident_card' }] };
    const inThread = {
      ...payload('ack'),
      message: card,
      container: { channel_id: 'C123', message_ts: '1.5', thread_ts: '1.0' },
    };
    await handleSlackActionRequest(inThread);
    expect(vi.mocked(refreshedIncidentCardResponse).mock.calls[0][0]).toMatchObject({
      channelId: 'C123',
      threadTs: '1.0',
    });

    // A top-level card (its own thread parent) keeps the confirmation in the channel.
    await handleSlackActionRequest({
      ...inThread,
      container: { channel_id: 'C123', message_ts: '1.0', thread_ts: '1.0' },
    });
    expect(vi.mocked(refreshedIncidentCardResponse).mock.calls[1][0].threadTs).toBeUndefined();
  });

  it('tells the second clicker the incident was already reopened', async () => {
    vi.mocked(executeChatOpsReopen).mockResolvedValue({
      incidentId: 'inc-1',
      command: 'REOPEN',
      source: 'CHATOPS',
      previousStatus: 'OPEN',
      status: 'OPEN',
      changed: false,
      assignment: null,
    });

    const body = await (await handleSlackActionRequest(payload('reopen'))).json();

    expect(body.text).toBe('ℹ️ Incident is already open: it was reopened already');
  });

  it('answers a refused reopen (another change got there first) with the reason', async () => {
    vi.mocked(executeChatOpsReopen).mockRejectedValue(
      new Error(
        'Incident changed from RESOLVED to ACKNOWLEDGED; refresh before applying this update.'
      )
    );

    const body = await (await handleSlackActionRequest(payload('reopen'))).json();

    expect(body.response_type).toBe('ephemeral');
    expect(body.text).toContain('Incident changed from RESOLVED to ACKNOWLEDGED');
  });

  it('routes snooze through the lifecycle adapter with the durable timer owned by the lifecycle transaction', async () => {
    const before = Date.now();
    const response = await handleSlackActionRequest(payload('snooze', { minutes: 30 }));
    const body = await response.json();

    expect(body.text).toContain('snoozed for 30m');
    expect(executeChatOpsLifecycleCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        incidentId: 'inc-1',
        command: 'SNOOZE',
        actor: { id: 'user-1', name: 'Alice' },
        eventMessage: 'Snoozed for 30m via Slack button by Alice',
        snoozedUntil: expect.any(Date),
      })
    );
    const call = vi.mocked(executeChatOpsLifecycleCommand).mock.calls[0]?.[0];
    expect(call?.snoozedUntil?.getTime()).toBeGreaterThanOrEqual(before + 30 * 60 * 1000);
    expect(prisma.incidentEvent.create).not.toHaveBeenCalled();
  });

  it("anchors snoozedUntil on Slack's click time so a re-run of the intent matches", async () => {
    const clicked = payload('snooze', { minutes: 30 });
    clicked.actions[0] = { ...clicked.actions[0], action_ts: '1767225600.123456' } as never;
    await handleSlackActionRequest(clicked);
    await handleSlackActionRequest(clicked);
    const calls = vi.mocked(executeChatOpsLifecycleCommand).mock.calls;
    const expected = Math.round(1767225600.123456 * 1000) + 30 * 60 * 1000;
    expect(calls.map(call => call[0].snoozedUntil?.getTime())).toEqual([expected, expected]);
  });

  it('rejects invalid snooze duration before lifecycle execution', async () => {
    const response = await handleSlackActionRequest(payload('snooze', { minutes: 0 }));
    const body = await response.json();

    expect(body.text).toContain('positive number of minutes');
    expect(executeChatOpsLifecycleCommand).not.toHaveBeenCalled();
  });

  it('returns a safe typed lifecycle failure to Slack', async () => {
    vi.mocked(executeChatOpsLifecycleCommand).mockRejectedValue(new Error('internal detail'));
    vi.mocked(chatOpsLifecycleErrorMessage).mockReturnValue(
      'You do not have permission to modify this incident.'
    );

    const response = await handleSlackActionRequest(payload('resolve'));
    const body = await response.json();

    expect(body.response_type).toBe('ephemeral');
    expect(body.text).toBe('⚠️ You do not have permission to modify this incident.');
    // Through response_url, a reply without this flag would overwrite the clicked card.
    expect(body.replace_original).toBe(false);
  });

  it('commits assign-me and its durable notification intent in one transaction', async () => {
    const response = await handleSlackActionRequest(payload('assign_me'));
    const body = await response.json();

    expect(body.text).toContain('assigned to');
    expect(executeChatOpsAssignment).toHaveBeenCalledWith(
      expect.objectContaining({ incidentId: 'inc-1', targetUserId: 'user-1' })
    );
  });

  it('does not enqueue a duplicate assign-me notification when already assigned', async () => {
    vi.mocked(executeChatOpsAssignment).mockResolvedValue({ changed: false });

    const response = await handleSlackActionRequest(payload('assign_me'));
    const body = await response.json();

    expect(body.text).toContain('already assigned');
    expect(executeChatOpsAssignment).toHaveBeenCalledTimes(1);
  });
  it('rethrows transient failures in the intent worker so the intent is retried', async () => {
    vi.mocked(executeChatOpsLifecycleCommand).mockRejectedValue(
      Object.assign(new Error('could not serialize access'), { code: 'P2034' })
    );

    await expect(
      handleSlackActionRequest({ ...payload('ack'), __opsknightIntentId: 'intent-1' })
    ).rejects.toThrow('could not serialize access');
  });

  it('still replies (no retry) when the worker hits a domain rejection', async () => {
    const { AppError } = await import('@/lib/errors');
    vi.mocked(executeChatOpsLifecycleCommand).mockRejectedValue(
      new AppError({ code: 'INCIDENT_ACCESS_DENIED' })
    );

    const response = await handleSlackActionRequest({
      ...payload('ack'),
      __opsknightIntentId: 'intent-1',
    });
    expect((await response.json()).response_type).toBe('ephemeral');
  });

  it('shows the real reason when Assign to Me is denied', async () => {
    vi.mocked(executeChatOpsAssignment).mockRejectedValue(new Error('denied'));
    vi.mocked(chatOpsLifecycleErrorMessage).mockReturnValue('You do not have permission.');

    const body = await (await handleSlackActionRequest(payload('assign_me'))).json();
    expect(body.text).toBe('⚠️ You do not have permission.');
  });

  it('produces no response for URL buttons and a Slack-renderable reply for malformed values', async () => {
    const url = await handleSlackActionRequest({
      ...payload('ack'),
      actions: [{ action_id: 'view_details' }],
    });
    expect(await url.json()).toBeNull();

    const bad = await handleSlackActionRequest({
      ...payload('ack'),
      actions: [{ value: '{oops' }],
    });
    expect((await bad.json()).text).toContain('no longer valid');
  });
});
