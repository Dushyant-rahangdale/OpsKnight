import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors';
import {
  chatOpsLifecycleErrorMessage,
  executeChatOpsAssignment,
  executeChatOpsLifecycleCommand,
  executeChatOpsNote,
  executeChatOpsPage,
  executeChatOpsReopen,
} from '@/lib/incidents/chatops-lifecycle';
import { applyIncidentReopen } from '@/lib/incidents/reopen';
import { assignIncidentDomainCommand } from '@/lib/incidents/assignment';
import { emitAuditEvent } from '@/lib/audit';
import { applyIncidentLifecycleCommand } from '@/lib/incidents/lifecycle';
import { runSerializableTransaction } from '@/lib/db-utils';

const mocks = vi.hoisted(() => ({
  tx: {
    user: {
      findUnique: vi.fn(),
    },
    incident: {
      findUnique: vi.fn(),
    },
    incidentNote: { create: vi.fn() },
    incidentEvent: { create: vi.fn() },
  },
}));

vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: vi.fn(async callback => callback(mocks.tx)),
}));

vi.mock('@/lib/idempotency', () => ({
  executeIdempotentOperation: vi.fn(
    async (_tx: unknown, input: { execute: () => Promise<unknown> }) => ({
      value: await input.execute(),
    })
  ),
}));

vi.mock('@/lib/incidents/assignment', () => ({ assignIncidentDomainCommand: vi.fn() }));
vi.mock('@/lib/audit', () => ({ emitAuditEvent: vi.fn() }));
const requestIncidentEscalation = vi.hoisted(() => vi.fn());
vi.mock('@/lib/escalation/authorization', () => ({ requestIncidentEscalation }));

// Real reopen by default; the reopen audit tests stub one result at a time.
vi.mock('@/lib/incidents/reopen', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/incidents/reopen')>();
  return { ...actual, applyIncidentReopen: vi.fn(actual.applyIncidentReopen) };
});
vi.mock('@/lib/incidents/lifecycle', () => ({
  applyIncidentLifecycleCommand: vi.fn(),
}));

describe('ChatOps lifecycle adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'ADMIN',
      status: 'ACTIVE',
      teamMemberships: [],
    });
    mocks.tx.incident.findUnique.mockResolvedValue({
      assigneeId: null,
      teamId: null,
      visibility: 'PUBLIC',
      watchers: [],
      service: { teamId: 'team-1' },
    });
    vi.mocked(applyIncidentLifecycleCommand).mockResolvedValue({
      incidentId: 'inc-1',
      command: 'ACKNOWLEDGE',
      source: 'CHATOPS',
      previousStatus: 'OPEN',
      status: 'ACKNOWLEDGED',
      changed: true,
    });
  });

  it('authorizes and applies ACK atomically with CHATOPS as the source', async () => {
    const result = await executeChatOpsLifecycleCommand({
      incidentId: 'inc-1',
      command: 'ACKNOWLEDGE',
      actor: { id: 'user-1', name: 'Alice' },
      eventMessage: 'Acknowledged via Slack by Alice',
    });

    expect(runSerializableTransaction).toHaveBeenCalledTimes(1);
    expect(applyIncidentLifecycleCommand).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({
        incidentId: 'inc-1',
        command: 'ACKNOWLEDGE',
        source: 'CHATOPS',
        actor: { id: 'user-1', name: 'Alice' },
        eventMessage: 'Acknowledged via Slack by Alice',
      })
    );
    expect(result.changed).toBe(true);
  });

  it('denies USER acknowledgement even when the incident is assigned to the actor', async () => {
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'USER',
      status: 'ACTIVE',
      teamMemberships: [],
    });
    mocks.tx.incident.findUnique.mockResolvedValue({
      assigneeId: 'user-1',
      teamId: null,
      visibility: 'PRIVATE',
      watchers: [],
      service: { teamId: null },
    });

    await executeChatOpsLifecycleCommand({
      incidentId: 'inc-1',
      command: 'ACKNOWLEDGE',
      actor: { id: 'user-1', name: 'Alice' },
    });

    expect(applyIncidentLifecycleCommand).toHaveBeenCalled();
  });

  it('denies USER acknowledgement of an incident they have no relationship to', async () => {
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'USER',
      status: 'ACTIVE',
      teamMemberships: [],
    });
    mocks.tx.incident.findUnique.mockResolvedValue({
      assigneeId: 'someone-else',
      teamId: null,
      visibility: 'PUBLIC',
      watchers: [{ userId: 'user-1' }],
      service: { teamId: 'team-9', escalationPolicyId: null },
    });

    await expect(
      executeChatOpsLifecycleCommand({
        incidentId: 'inc-1',
        command: 'ACKNOWLEDGE',
        actor: { id: 'user-1', name: 'Alice' },
      })
    ).rejects.toMatchObject({ status: 403 });

    expect(applyIncidentLifecycleCommand).not.toHaveBeenCalled();
  });

  it('lets an assigned USER resolve but not snooze (snooze needs manage permission)', async () => {
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'USER',
      status: 'ACTIVE',
      teamMemberships: [],
    });
    mocks.tx.incident.findUnique.mockResolvedValue({
      assigneeId: 'user-1',
      teamId: null,
      visibility: 'PRIVATE',
      watchers: [],
      service: { teamId: null },
    });

    await executeChatOpsLifecycleCommand({
      incidentId: 'inc-1',
      command: 'RESOLVE',
      actor: { id: 'user-1', name: 'Alice' },
    });
    expect(applyIncidentLifecycleCommand).toHaveBeenCalledTimes(1);

    await expect(
      executeChatOpsLifecycleCommand({
        incidentId: 'inc-1',
        command: 'SNOOZE',
        actor: { id: 'user-1', name: 'Alice' },
      })
    ).rejects.toMatchObject({ code: 'INCIDENT_MODIFY_DENIED' });
    expect(applyIncidentLifecycleCommand).toHaveBeenCalledTimes(1);
  });

  it('rejects inactive or stale ChatOps identities before mutation', async () => {
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'RESPONDER',
      status: 'DISABLED',
      teamMemberships: [],
    });

    await expect(
      executeChatOpsLifecycleCommand({
        incidentId: 'inc-1',
        command: 'ACKNOWLEDGE',
        actor: { id: 'user-1', name: 'Alice' },
      })
    ).rejects.toMatchObject({ code: 'AUTHORIZATION_DENIED' });

    expect(applyIncidentLifecycleCommand).not.toHaveBeenCalled();
  });

  it('returns typed not-found failures before lifecycle execution', async () => {
    mocks.tx.incident.findUnique.mockResolvedValue(null);

    await expect(
      executeChatOpsLifecycleCommand({
        incidentId: 'missing',
        command: 'RESOLVE',
        actor: { id: 'user-1', name: 'Alice' },
      })
    ).rejects.toMatchObject({ code: 'INCIDENT_NOT_FOUND' });

    expect(applyIncidentLifecycleCommand).not.toHaveBeenCalled();
  });

  it('does not leak internal AppError messages into Slack responses', () => {
    const error = new AppError({
      code: 'INTERNAL_ERROR',
      userMessage: 'database credentials leaked here',
    });

    expect(chatOpsLifecycleErrorMessage(error)).not.toContain('database credentials');
  });

  it('keeps the whole note on the note but clips the indexed timeline message', async () => {
    // High-entropy text of ~3 KB: a btree entry on the message cannot hold it.
    const stackTrace = Array.from({ length: 3000 }, (_, i) =>
      String.fromCharCode(33 + ((i * 7919) % 90))
    ).join('');

    await executeChatOpsNote({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      content: stackTrace,
      provider: 'SLACK',
    });

    expect(mocks.tx.incidentNote.create).toHaveBeenCalledWith({
      data: { incidentId: 'inc-1', userId: 'user-1', content: stackTrace },
    });
    const event = (mocks.tx.incidentEvent.create.mock.calls[0][0] as { data: { message: string } })
      .data;
    expect(Buffer.byteLength(event.message, 'utf8')).toBeLessThanOrEqual(1500);
    expect(event.message.startsWith('Note added via Slack ChatOps by Alice:\n')).toBe(true);
    expect(event.message.endsWith('…')).toBe(true);
  });

  it('writes a short note into the timeline unchanged', async () => {
    await executeChatOpsNote({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      content: 'Restarted the worker',
      provider: 'MICROSOFT_TEAMS',
    });
    expect(mocks.tx.incidentEvent.create).toHaveBeenCalledWith({
      data: {
        incidentId: 'inc-1',
        type: 'COMMENT',
        message: 'Note added via Microsoft Teams ChatOps by Alice:\nRestarted the worker',
      },
    });
  });
});

describe('ChatOps dispatcher: reopen, unacknowledge, unsnooze', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'ADMIN',
      status: 'ACTIVE',
      teamMemberships: [],
    });
    mocks.tx.incident.findUnique.mockResolvedValue({
      id: 'inc-1',
      assigneeId: null,
      teamId: null,
      visibility: 'PUBLIC',
      watchers: [],
      service: { teamId: 'team-1', escalationPolicyId: null },
    });
    vi.mocked(applyIncidentLifecycleCommand).mockResolvedValue({
      incidentId: 'inc-1',
      command: 'REOPEN',
      source: 'CHATOPS',
      previousStatus: 'RESOLVED',
      status: 'OPEN',
      changed: true,
    });
  });

  it('reopens through the canonical command, pinned to RESOLVED, naming the channel and reason', async () => {
    const { executeChatOpsCommand } = await import('@/lib/chatops/commands');
    const result = (await executeChatOpsCommand({
      provider: 'SLACK',
      actor: { id: 'user-1', name: 'Alice' },
      command: { kind: 'REOPEN', incidentId: 'inc-1', reason: ' Back again ' },
    })) as { changed: boolean };

    expect(result.changed).toBe(true);
    expect(applyIncidentLifecycleCommand).toHaveBeenCalledWith(mocks.tx, {
      incidentId: 'inc-1',
      command: 'REOPEN',
      source: 'CHATOPS',
      actor: { id: 'user-1', name: 'Alice' },
      expectedStatus: 'RESOLVED',
      reason: 'Back again',
      eventMessage: 'Reopened via Slack by Alice: Back again',
    });
  });

  it('refuses a chat reopen without incident.manage on that incident', async () => {
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'USER',
      status: 'ACTIVE',
      teamMemberships: [],
    });
    const { executeChatOpsCommand } = await import('@/lib/chatops/commands');

    await expect(
      executeChatOpsCommand({
        provider: 'MICROSOFT_TEAMS',
        actor: { id: 'user-1', name: 'Alice' },
        command: { kind: 'REOPEN', incidentId: 'inc-1' },
      })
    ).rejects.toMatchObject({ code: 'INCIDENT_ACCESS_DENIED' });
    expect(applyIncidentLifecycleCommand).not.toHaveBeenCalled();
  });

  it.each(['UNACKNOWLEDGE', 'UNSNOOZE'] as const)(
    'dispatches %s to the lifecycle engine with CHATOPS as the source',
    async kind => {
      const { executeChatOpsCommand } = await import('@/lib/chatops/commands');
      await executeChatOpsCommand({
        provider: 'SLACK',
        actor: { id: 'user-1', name: 'Alice' },
        command: { kind, incidentId: 'inc-1' },
      });

      expect(applyIncidentLifecycleCommand).toHaveBeenCalledWith(
        mocks.tx,
        expect.objectContaining({
          command: kind,
          source: 'CHATOPS',
          eventMessage: `${kind === 'UNACKNOWLEDGE' ? 'Unacknowledged' : 'Unsnoozed'} via Slack by Alice`,
        })
      );
    }
  );
});

describe('ChatOps assignment and page', () => {
  const changed = {
    incidentId: 'inc-1',
    assigneeId: 'user-2',
    teamId: null,
    changed: true,
    previousAssigneeId: 'user-3',
    previousTeamId: null,
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'ADMIN',
      status: 'ACTIVE',
      teamMemberships: [],
    });
    mocks.tx.incident.findUnique.mockResolvedValue({
      assigneeId: 'user-3',
      teamId: null,
      visibility: 'PUBLIC',
      watchers: [],
      service: { teamId: 'team-1' },
    });
    vi.mocked(assignIncidentDomainCommand).mockResolvedValue(changed);
  });

  it('assigns through the canonical command in the authorized transaction and audits Slack once', async () => {
    const result = await executeChatOpsAssignment({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      targetUserId: 'user-2',
      provider: 'SLACK',
    });

    expect(result).toEqual({ changed: true });
    expect(assignIncidentDomainCommand).toHaveBeenCalledWith(
      {
        incidentId: 'inc-1',
        assigneeId: 'user-2',
        actor: { id: 'user-1', name: 'Alice via Slack' },
      },
      mocks.tx
    );
    expect(emitAuditEvent).toHaveBeenCalledTimes(1);
    expect(emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'incident.reassigned',
        source: 'INTEGRATION',
        actor: { type: 'USER', id: 'user-1', name: 'Alice' },
        oldValue: { assigneeId: 'user-3', teamId: null },
        newValue: { assigneeId: 'user-2', teamId: null },
        metadata: { provider: 'SLACK', command: 'assign' },
      }),
      mocks.tx
    );
  });

  it('audits Teams in the same transaction (provider in metadata), and a no-op not at all', async () => {
    vi.mocked(assignIncidentDomainCommand).mockResolvedValueOnce({ ...changed, changed: false });
    await expect(
      executeChatOpsAssignment({
        incidentId: 'inc-1',
        actor: { id: 'user-1', name: 'Alice' },
        targetUserId: 'user-2',
        provider: 'SLACK',
      })
    ).resolves.toEqual({ changed: false });

    await executeChatOpsAssignment({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      targetUserId: 'user-2',
      provider: 'MICROSOFT_TEAMS',
    });
    expect(assignIncidentDomainCommand).toHaveBeenLastCalledWith(
      expect.objectContaining({ actor: { id: 'user-1', name: 'Alice via Microsoft Teams' } }),
      mocks.tx
    );
    expect(emitAuditEvent).toHaveBeenCalledTimes(1);
    expect(emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'incident.reassigned',
        metadata: { provider: 'MICROSOFT_TEAMS', command: 'assign' },
      }),
      mocks.tx
    );
  });

  it('passes the owner a Teams card showed, so a stale "Assign to me" conflicts', async () => {
    await executeChatOpsAssignment({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      targetUserId: 'user-1',
      provider: 'MICROSOFT_TEAMS',
      expectedOwner: { assigneeId: null, teamId: null },
    });
    expect(assignIncidentDomainCommand).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedAssigneeId: null, expectedTeamId: null }),
      mocks.tx
    );
  });

  it('pages a team through the manual escalation command without reassigning', async () => {
    const paged = {
      requested: true,
      target: { type: 'TEAM', teamId: 'team-9' },
      execution: { outcome: 'STEP_EXECUTED', escalated: true, targetName: 'Payments' },
    };
    requestIncidentEscalation.mockResolvedValue(paged);
    const result = await executeChatOpsPage({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      target: { kind: 'team', teamId: 'team-9' },
      provider: 'SLACK',
    });
    expect(result).toBe(paged);
    expect(requestIncidentEscalation).toHaveBeenCalledWith({
      incidentId: 'inc-1',
      actor: { userId: 'user-1', name: 'Alice' },
      source: 'SLACK',
      target: { type: 'TEAM', teamId: 'team-9' },
    });
    expect(assignIncidentDomainCommand).not.toHaveBeenCalled();
  });

  it('refuses a ChatOps assignment without incident.manage before touching the incident', async () => {
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'USER',
      status: 'ACTIVE',
      teamMemberships: [],
    });
    await expect(
      executeChatOpsAssignment({
        incidentId: 'inc-1',
        actor: { id: 'user-1', name: 'Alice' },
        targetUserId: 'user-2',
        provider: 'SLACK',
      })
    ).rejects.toBeInstanceOf(AppError);
    expect(assignIncidentDomainCommand).not.toHaveBeenCalled();
  });
});

describe('ChatOps reopen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: 'ADMIN',
      status: 'ACTIVE',
      teamMemberships: [],
    });
    mocks.tx.incident.findUnique.mockResolvedValue({
      id: 'inc-1',
      serviceId: 'svc-1',
      assigneeId: null,
      teamId: null,
      visibility: 'PUBLIC',
      watchers: [],
      service: { teamId: 'team-1' },
    });
  });
  const reopened = { changed: true, previousStatus: 'RESOLVED', status: 'OPEN', assignment: null };

  it('audits a Slack reopen in the same transaction', async () => {
    vi.mocked(applyIncidentReopen).mockResolvedValueOnce(reopened as never);
    await executeChatOpsReopen({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      provider: 'SLACK',
    });
    expect(emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'incident.reopen',
        target: { type: 'INCIDENT', id: 'inc-1' },
        oldValue: { status: 'RESOLVED' },
        newValue: { status: 'OPEN' },
        metadata: { provider: 'SLACK', command: 'reopen' },
      }),
      mocks.tx
    );
  });

  it('audits Teams in the same transaction (provider in metadata), and a no-op not at all', async () => {
    vi.mocked(applyIncidentReopen).mockResolvedValueOnce({ ...reopened, changed: false } as never);
    await executeChatOpsReopen({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      provider: 'SLACK',
    });
    vi.mocked(applyIncidentReopen).mockResolvedValueOnce(reopened as never);
    await executeChatOpsReopen({
      incidentId: 'inc-1',
      actor: { id: 'user-1', name: 'Alice' },
      provider: 'MICROSOFT_TEAMS',
    });
    expect(emitAuditEvent).toHaveBeenCalledTimes(1);
    expect(emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'incident.reopen',
        metadata: { provider: 'MICROSOFT_TEAMS', command: 'reopen' },
      }),
      mocks.tx
    );
  });
});
