import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apply: vi.fn(),
  findTarget: vi.fn(),
  notificationFindFirst: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  default: { notification: { findFirst: mocks.notificationFindFirst } },
}));
vi.mock('@/lib/env-validation', () => ({ getBaseUrl: () => 'https://ops.example.com' }));
vi.mock('@/lib/notification-providers', () => ({
  getSMSConfig: vi.fn().mockResolvedValue({ authToken: 'twilio-secret', provider: 'twilio' }),
}));
vi.mock('@/lib/notifications/remote-actions', async original => ({
  ...(await original<typeof import('@/lib/notifications/remote-actions')>()),
  applyNotificationAction: mocks.apply,
  findSmsReplyTarget: mocks.findTarget,
}));

import { POST as smsReply } from '@/app/api/webhooks/notifications/twilio/sms/route';
import { GET as linkGet, POST as linkPost } from '@/app/api/notifications/action/route';
import { createNotificationActionToken } from '@/lib/notifications/action-token';

function twilioRequest(body: Record<string, string>, signature?: string) {
  const url = 'https://ops.example.com/api/webhooks/notifications/twilio/sms';
  const params = new URLSearchParams(body);
  const sorted = Array.from(params.keys())
    .sort()
    .map(key => `${key}${params.get(key) || ''}`)
    .join('');
  const valid = createHmac('sha1', 'twilio-secret').update(`${url}${sorted}`).digest('base64');
  return new NextRequest(url, {
    method: 'POST',
    body: params.toString(),
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signature ?? valid,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXTAUTH_SECRET = 'x'.repeat(40);
});

describe('Twilio SMS reply webhook', () => {
  it('rejects an unsigned request before reading anything', async () => {
    const response = await smsReply(
      twilioRequest({ From: '+1555', MessageSid: 'SM1', Body: '4' }, 'bad')
    );
    expect(response.status).toBe(401);
    expect(mocks.findTarget).not.toHaveBeenCalled();
  });

  it('acknowledges the matching page with the message SID as the replay key', async () => {
    mocks.findTarget.mockResolvedValue({ kind: 'TARGET', notificationId: 'n-1', userId: 'u-1' });
    mocks.apply.mockResolvedValue({
      outcome: 'DONE',
      incident: { id: 'inc-1', title: 'DB <down>', status: 'ACKNOWLEDGED' },
    });
    const response = await smsReply(
      twilioRequest({ From: '+1555', MessageSid: 'SM1', Body: '4 1234' })
    );
    expect(response.status).toBe(200);
    expect(mocks.findTarget).toHaveBeenCalledWith('+1555', '1234');
    expect(mocks.apply).toHaveBeenCalledWith({
      notificationId: 'n-1',
      userId: 'u-1',
      action: 'ACKNOWLEDGE',
      via: 'SMS',
      replayKey: 'SM1',
    });
    const xml = await response.text();
    expect(xml).toContain('<Message>OpsKnight: incident acknowledged: DB &lt;down&gt;</Message>');
  });

  it('answers unknown text with help and does nothing', async () => {
    const response = await smsReply(
      twilioRequest({ From: '+1555', MessageSid: 'SM2', Body: 'what?' })
    );
    expect(await response.text()).toContain('reply 4 to acknowledge');
    expect(mocks.findTarget).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it('does nothing and asks for the code when the reply is ambiguous', async () => {
    mocks.findTarget.mockResolvedValue({ kind: 'AMBIGUOUS' });
    const response = await smsReply(
      twilioRequest({ From: '+1555', MessageSid: 'SM4', Body: '6' })
    );
    expect(await response.text()).toContain('Reply 6 followed by the 4-digit code');
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it('passes the same MessageSid as the replay key on a Twilio retry', async () => {
    mocks.findTarget.mockResolvedValue({ kind: 'TARGET', notificationId: 'n-1', userId: 'u-1' });
    mocks.apply
      .mockResolvedValueOnce({ outcome: 'DONE', incident: { id: 'i', title: 'DB', status: 'ACKNOWLEDGED' } })
      .mockResolvedValueOnce({ outcome: 'ALREADY', incident: { id: 'i', title: 'DB', status: 'ACKNOWLEDGED' } });
    const body = { From: '+1555', MessageSid: 'SM-same', Body: '4' };
    await smsReply(twilioRequest(body));
    const second = await smsReply(twilioRequest(body));
    expect(mocks.apply.mock.calls.map(call => call[0].replayKey)).toEqual(['SM-same', 'SM-same']);
    expect(await second.text()).toContain('already acknowledged');
  });

  it('says so when no page matches', async () => {
    mocks.findTarget.mockResolvedValue({ kind: 'NONE' });
    const response = await smsReply(
      twilioRequest({ From: '+1555', MessageSid: 'SM3', Body: '6 9999' })
    );
    expect(await response.text()).toContain('no recent page to this number matches');
    expect(mocks.apply).not.toHaveBeenCalled();
  });
});

describe('email action link', () => {
  const token = () =>
    createNotificationActionToken({ notificationId: 'n-1', userId: 'u-1', action: 'ACKNOWLEDGE' });

  it('GET only renders a confirmation form (link scanners change nothing)', async () => {
    mocks.notificationFindFirst.mockResolvedValue({
      incident: { title: '<script>x</script>', status: 'OPEN' },
    });
    const t = token();
    const response = await linkGet(
      new NextRequest(`https://ops.example.com/api/notifications/action?token=${encodeURIComponent(t)}`)
    );
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<form method="post">');
    expect(html).not.toContain('<script>x');
    expect(mocks.notificationFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'n-1', userId: 'u-1' } })
    );
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it('GET with a bad token says the link expired', async () => {
    const response = await linkGet(
      new NextRequest('https://ops.example.com/api/notifications/action?token=nope')
    );
    expect(response.status).toBe(410);
  });

  it('POST acts once, keyed by the token nonce', async () => {
    mocks.apply.mockResolvedValue({
      outcome: 'DONE',
      incident: { id: 'inc-1', title: 'DB', status: 'ACKNOWLEDGED' },
    });
    const t = token();
    const response = await linkPost(
      new NextRequest('https://ops.example.com/api/notifications/action', {
        method: 'POST',
        body: new URLSearchParams({ token: t }).toString(),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      })
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('incident acknowledged');
    const call = mocks.apply.mock.calls[0][0];
    expect(call).toMatchObject({
      notificationId: 'n-1',
      userId: 'u-1',
      action: 'ACKNOWLEDGE',
      via: 'LINK',
    });
    expect(call.replayKey).toMatch(/^link:[a-f0-9]{32}$/);
  });

  it('POST with a forged token does nothing', async () => {
    const response = await linkPost(
      new NextRequest('https://ops.example.com/api/notifications/action', {
        method: 'POST',
        body: 'token=abc.def',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      })
    );
    expect(response.status).toBe(410);
    expect(mocks.apply).not.toHaveBeenCalled();
  });
});
