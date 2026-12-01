import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  notificationFindFirst: vi.fn(),
  notificationUpdateMany: vi.fn(),
  feedbackCreate: vi.fn(),
  feedbackDeleteMany: vi.fn(),
  attemptUpdateMany: vi.fn(),
  incidentFindUnique: vi.fn(),
  executeLifecycle: vi.fn(),
  mayAct: vi.fn(),
  audit: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    notification: {
      findFirst: mocks.notificationFindFirst,
      updateMany: mocks.notificationUpdateMany,
    },
    notificationProviderFeedback: {
      create: mocks.feedbackCreate,
      deleteMany: mocks.feedbackDeleteMany,
    },
    notificationDeliveryAttempt: { updateMany: mocks.attemptUpdateMany },
    incident: { findUnique: mocks.incidentFindUnique },
  },
}));
vi.mock('@/lib/notification-providers', () => ({
  getVoiceConfig: vi.fn().mockResolvedValue({ authToken: 'twilio-secret' }),
  getTwilioVoiceCallbackCredentials: vi.fn().mockResolvedValue({ authToken: 'twilio-secret' }),
}));
vi.mock('@/lib/app-url', () => ({
  getAppUrl: vi.fn().mockResolvedValue('https://ops.example.com'),
}));
vi.mock('@/lib/incidents/lifecycle', () => ({
  applyIncidentLifecycleCommand: (_tx: unknown, input: unknown) => mocks.executeLifecycle(input),
}));
vi.mock('@/lib/db-utils', () => ({
  runSerializableTransaction: (fn: (tx: unknown) => unknown) => fn({ tag: 'voice-ack-tx' }),
}));
vi.mock('@/lib/access/user-incident-access', () => ({ userMayActOnIncident: mocks.mayAct }));
vi.mock('@/lib/audit', () => ({ emitAuditEvent: mocks.audit }));

import { POST } from '@/app/api/webhooks/notifications/twilio/voice/gather/route';
import { createVoiceCallbackToken } from '@/lib/voice/token';

function requestFor(token: string, body: string, signatureOverride?: string) {
  const url = `https://ops.example.com/api/webhooks/notifications/twilio/voice/gather?token=${encodeURIComponent(token)}`;
  const params = new URLSearchParams(body);
  const sorted = Array.from(params.keys())
    .sort()
    .map(key => `${key}${params.get(key) || ''}`)
    .join('');
  const signature = createHmac('sha1', 'twilio-secret').update(`${url}${sorted}`).digest('base64');
  return new NextRequest(url, {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signatureOverride ?? signature,
    },
  });
}

describe('Twilio voice DTMF acknowledgement', () => {
  beforeEach(() => {
    mocks.mayAct.mockResolvedValue(true);
    mocks.audit.mockResolvedValue(undefined);
    mocks.executeLifecycle.mockResolvedValue({
      changed: true,
      previousStatus: 'OPEN',
      status: 'ACKNOWLEDGED',
    });
    vi.clearAllMocks();
    process.env.VOICE_CALLBACK_SIGNING_SECRET = 'test-voice-signing-secret-at-least-32-characters';
    mocks.notificationFindFirst.mockResolvedValue({
      id: 'notification-1',
      user: { id: 'user-1', name: 'Jane' },
      incident: { status: 'OPEN', escalationGeneration: 3 },
    });
    mocks.notificationUpdateMany.mockResolvedValue({ count: 1 });
    mocks.feedbackCreate.mockResolvedValue({ id: 'feedback-1' });
    mocks.executeLifecycle.mockResolvedValue({ status: 'ACKNOWLEDGED', changed: true });
    mocks.attemptUpdateMany.mockResolvedValue({ count: 1 });
  });

  function token() {
    return createVoiceCallbackToken({
      notificationId: 'notification-1',
      userId: 'user-1',
      incidentId: 'incident-1',
      escalationGeneration: 3,
    });
  }

  it('uses the canonical lifecycle command after both signatures and identities validate', async () => {
    const response = await POST(requestFor(token(), 'CallSid=CA123&Digits=1'));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('incident has been acknowledged');
    expect(mocks.executeLifecycle).toHaveBeenCalledWith(
      expect.objectContaining({
        incidentId: 'incident-1',
        command: 'ACKNOWLEDGE',
        source: 'VOICE',
        expectedStatus: 'OPEN',
        actor: { id: 'user-1', name: 'Jane' },
      })
    );
    expect(mocks.attemptUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ outcome: 'ACKNOWLEDGED' }) })
    );
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    // Written on the acknowledgement's own transaction, not after it.
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'incident.acknowledged', metadata: expect.anything() }),
      { tag: 'voice-ack-tx' }
    );
  });

  it('refuses a callee who may no longer acknowledge the incident', async () => {
    mocks.mayAct.mockResolvedValue(false);
    const response = await POST(requestFor(token(), 'CallSid=CA123&Digits=1'));
    // 200 so Twilio speaks the refusal instead of its generic application error.
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('not allowed to acknowledge');
    expect(mocks.feedbackCreate).not.toHaveBeenCalled();
    expect(mocks.executeLifecycle).not.toHaveBeenCalled();
  });

  it('rejects an invalid Twilio signature before reading notification state', async () => {
    const response = await POST(requestFor(token(), 'CallSid=CA123&Digits=1', 'invalid'));
    expect(response.status).toBe(401);
    expect(mocks.notificationFindFirst).not.toHaveBeenCalled();
    expect(mocks.executeLifecycle).not.toHaveBeenCalled();
  });

  it('speaks a stale-call message with 200 for an expired link or an unknown page', async () => {
    const expired = await POST(requestFor('not-a-token', 'CallSid=CA123&Digits=1'));
    expect(expired.status).toBe(200);
    expect(await expired.text()).toContain('This alert is no longer active.');

    mocks.notificationFindFirst.mockResolvedValue(null);
    const unknown = await POST(requestFor(token(), 'CallSid=CA123&Digits=1'));
    expect(unknown.status).toBe(200);
    expect(await unknown.text()).toContain('This alert is no longer active.');
    expect(mocks.executeLifecycle).not.toHaveBeenCalled();
  });

  it('speaks a failure message with 200 when processing throws', async () => {
    mocks.notificationFindFirst.mockRejectedValue(new Error('db down'));
    const response = await POST(requestFor(token(), 'CallSid=CA123&Digits=1'));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(
      'We could not process that. Please acknowledge in OpsKnight.'
    );
  });

  it('does not acknowledge a superseded escalation generation', async () => {
    mocks.notificationFindFirst.mockResolvedValue({
      id: 'notification-1',
      user: { id: 'user-1', name: 'Jane' },
      incident: { status: 'OPEN', escalationGeneration: 4 },
    });
    const response = await POST(requestFor(token(), 'CallSid=CA123&Digits=1'));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('earlier escalation');
    expect(mocks.executeLifecycle).not.toHaveBeenCalled();
  });

  it('ignores digits other than one', async () => {
    const response = await POST(requestFor(token(), 'CallSid=CA123&Digits=2'));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('No acknowledgement');
    expect(mocks.executeLifecycle).not.toHaveBeenCalled();
  });
});
