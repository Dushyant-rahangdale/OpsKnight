import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  voice: vi.fn(),
  sms: vi.fn(),
  whatsapp: vi.fn(),
  notify: vi.fn(),
  prisma: {
    systemConfig: { findUnique: vi.fn(), upsert: vi.fn() },
    userAlertsContact: { findMany: vi.fn() },
  },
}));

vi.mock('@/lib/notification-providers', () => ({
  getVoiceConfig: h.voice,
  getSMSConfig: h.sms,
  getWhatsAppConfig: h.whatsapp,
}));
vi.mock('@/lib/in-app-notifications', () => ({ createInAppNotifications: h.notify }));
vi.mock('@/lib/prisma', () => ({ default: h.prisma }));
vi.mock('@/lib/env-validation', () => ({ getBaseUrl: () => 'https://ops.example.com' }));

import {
  ALERTS_CONTACT_LINK_TTL_MS,
  alertsContactHash,
  buildAlertsVCard,
  collectAlertsContactNumbers,
  createAlertsContactToken,
  escapeVCardText,
  foldVCardLine,
  getAlertsContactNumbers,
  normalizePhoneNumber,
  notifyAlertsContactChanges,
  verifyAlertsContactToken,
} from '@/lib/notifications/alerts-contact';

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXTAUTH_SECRET = 'test-secret-that-is-long-enough-for-hmac-signing';
  h.voice.mockResolvedValue({ enabled: true, provider: 'twilio', fromNumber: '+1 (555) 010-0001' });
  h.sms.mockResolvedValue({ enabled: true, provider: 'twilio', fromNumber: '+15550100001' });
  h.whatsapp.mockResolvedValue({
    enabled: true,
    provider: 'twilio',
    whatsappNumber: 'whatsapp:+15550100002',
  });
});

describe('numbers', () => {
  it.each([
    ['+1 (555) 010-0001', '+15550100001'],
    ['whatsapp:+44 20 7946 0000', '+442079460000'],
    ['15550100001', '+15550100001'],
    ['  +91-98765-43210 ', '+919876543210'],
    ['not a number', null],
    ['+1234', null],
    ['+1234567890123456', null],
    ['', null],
    [undefined, null],
    [42, null],
  ])('normalizes %j to %j', (raw, expected) => {
    expect(normalizePhoneNumber(raw)).toBe(expected);
  });

  it('dedupes one number used by several channels and orders the result', () => {
    expect(
      collectAlertsContactNumbers([
        { channel: 'WHATSAPP', number: 'whatsapp:+15550100002' },
        { channel: 'SMS', number: '+1 555 010 0001' },
        { channel: 'VOICE', number: '+15550100001' },
        { channel: 'SMS', number: null },
      ])
    ).toEqual([
      { number: '+15550100001', channels: ['VOICE', 'SMS'] },
      { number: '+15550100002', channels: ['WHATSAPP'] },
    ]);
  });

  it('reads every enabled provider number', async () => {
    expect(await getAlertsContactNumbers()).toEqual([
      { number: '+15550100001', channels: ['VOICE', 'SMS'] },
      { number: '+15550100002', channels: ['WHATSAPP'] },
    ]);
  });

  it('is empty (card hidden) when no voice, SMS or WhatsApp provider is configured', async () => {
    h.voice.mockResolvedValue({ enabled: false, provider: null });
    h.sms.mockResolvedValue({ enabled: false, provider: null });
    h.whatsapp.mockResolvedValue({ enabled: false, provider: null });
    expect(await getAlertsContactNumbers()).toEqual([]);
  });

  it('ignores disabled channels and AWS SNS, which has no sender number', async () => {
    h.voice.mockResolvedValue({ enabled: false, provider: null, fromNumber: '+15550100009' });
    h.sms.mockResolvedValue({ enabled: true, provider: 'aws-sns', fromNumber: '+15550100008' });
    h.whatsapp.mockResolvedValue({ enabled: false, provider: null });
    expect(await getAlertsContactNumbers()).toEqual([]);
  });

  it('hashes the number set, not the channels', () => {
    const a = alertsContactHash([{ number: '+1555', channels: ['SMS'] }]);
    expect(alertsContactHash([{ number: '+1555', channels: ['VOICE', 'SMS'] }])).toBe(a);
    expect(alertsContactHash([{ number: '+1556', channels: ['SMS'] }])).not.toBe(a);
  });
});

describe('vCard', () => {
  it('escapes TEXT values', () => {
    expect(escapeVCardText('a\\b,c;d\ne\r\nf')).toBe('a\\\\b\\,c\\;d\\ne\\nf');
  });

  it('leaves lines of 75 octets alone and folds longer ones', () => {
    expect(foldVCardLine('x'.repeat(75))).toBe('x'.repeat(75));
    const folded = foldVCardLine('x'.repeat(200));
    const lines = folded.split('\r\n');
    expect(lines[0]).toHaveLength(75);
    for (const line of lines.slice(1)) {
      expect(line.startsWith(' ')).toBe(true);
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    }
    expect(lines.map((line, index) => (index ? line.slice(1) : line)).join('')).toBe(
      'x'.repeat(200)
    );
  });

  it('never splits a multi-byte character when folding', () => {
    const folded = foldVCardLine(`NOTE:${'é'.repeat(80)}`);
    for (const line of folded.split('\r\n')) {
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
      expect(line).not.toContain('�');
    }
    expect(folded.split('\r\n ').join('')).toBe(`NOTE:${'é'.repeat(80)}`);
  });

  it('builds a CRLF card with every number, the name, and a folded photo', () => {
    const card = buildAlertsVCard({
      numbers: [
        { number: '+15550100001', channels: ['VOICE', 'SMS'] },
        { number: '+15550100002', channels: ['WHATSAPP'] },
      ],
      photoPngBase64: 'A'.repeat(300),
    });
    expect(card.endsWith('END:VCARD\r\n')).toBe(true);
    expect(card.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    const unfolded = card.replace(/\r\n /g, '');
    expect(unfolded.split('\r\n')).toEqual([
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:OpsKnight Alerts',
      'N:OpsKnight Alerts;;;;',
      'ORG:OpsKnight',
      'TEL;TYPE=work,voice,text:+15550100001',
      'TEL;TYPE=work,text:+15550100002',
      'URL:https://ops.example.com/',
      `PHOTO;ENCODING=b;TYPE=PNG:${'A'.repeat(300)}`,
      'END:VCARD',
      '',
    ]);
    for (const line of card.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });

  it('omits the photo when the logo is unavailable', () => {
    const card = buildAlertsVCard({ numbers: [{ number: '+15550100001', channels: ['SMS'] }] });
    expect(card).not.toContain('PHOTO');
  });
});

describe('signed link', () => {
  const now = 1_800_000_000_000;

  it('round-trips the user id within ten minutes', async () => {
    const token = await createAlertsContactToken('user-1', now);
    expect(await verifyAlertsContactToken(token, now + ALERTS_CONTACT_LINK_TTL_MS - 1)).toBe(
      'user-1'
    );
  });

  it('expires', async () => {
    const token = await createAlertsContactToken('user-1', now);
    expect(await verifyAlertsContactToken(token, now + ALERTS_CONTACT_LINK_TTL_MS)).toBeNull();
  });

  const otherUser = Buffer.from('user-2').toString('base64url');
  it.each([
    ['a tampered user', (t: string) => [otherUser, ...t.split('.').slice(1)].join('.')],
    ['a tampered expiry', (t: string) => t.replace(/\.(\d+)\./, (_m, e) => `.${Number(e) - 1}.`)],
    ['a tampered signature', (t: string) => `${t.slice(0, -2)}xx`],
    ['an extra segment', (t: string) => `${t}.x`],
    ['garbage', () => 'not-a-token'],
    ['an empty token', () => ''],
  ])('rejects %s', async (_label, mutate) => {
    const token = mutate(await createAlertsContactToken('user-1', now));
    expect(await verifyAlertsContactToken(token, now)).toBeNull();
  });

  it('rejects an expiry beyond the lifetime (a token not issued by us)', async () => {
    const token = await createAlertsContactToken('user-1', now + 60 * 60 * 1000);
    expect(await verifyAlertsContactToken(token, now)).toBeNull();
  });

  it('rejects a token signed with another secret', async () => {
    const token = await createAlertsContactToken('user-1', now);
    process.env.NEXTAUTH_SECRET = 'another-secret-that-is-long-enough-for-hmac-signing';
    expect(await verifyAlertsContactToken(token, now)).toBeNull();
  });
});

describe('numbers-changed notice', () => {
  it('does nothing without numbers', async () => {
    h.voice.mockResolvedValue({ enabled: false });
    h.sms.mockResolvedValue({ enabled: false });
    h.whatsapp.mockResolvedValue({ enabled: false });
    expect(await notifyAlertsContactChanges()).toBe(0);
    expect(h.prisma.systemConfig.findUnique).not.toHaveBeenCalled();
  });

  it('does nothing while the number set is unchanged', async () => {
    const hash = alertsContactHash(await getAlertsContactNumbers());
    h.prisma.systemConfig.findUnique.mockResolvedValue({ value: { hash } });
    expect(await notifyAlertsContactChanges()).toBe(0);
    expect(h.prisma.userAlertsContact.findMany).not.toHaveBeenCalled();
  });

  it('tells each user with an older saved card once per number set, then records the set', async () => {
    const hash = alertsContactHash(await getAlertsContactNumbers());
    h.prisma.systemConfig.findUnique.mockResolvedValue({ value: { hash: 'old' } });
    h.prisma.userAlertsContact.findMany.mockResolvedValueOnce([{ userId: 'u1' }, { userId: 'u2' }]);

    expect(await notifyAlertsContactChanges()).toBe(2);
    expect(h.prisma.userAlertsContact.findMany.mock.calls[0][0].where).toEqual({
      user: { status: 'ACTIVE' },
      NOT: { numbersHash: hash },
    });
    expect(h.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        userIds: ['u1', 'u2'],
        title: 'OpsKnight numbers changed',
        dedupeKey: `alerts-contact-numbers:${hash}`,
      })
    );
    expect(h.prisma.systemConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { value: { hash } } })
    );
  });

  it('pages through many users', async () => {
    h.prisma.systemConfig.findUnique.mockResolvedValue(null);
    const page = Array.from({ length: 500 }, (_, i) => ({
      userId: `u${String(i).padStart(4, '0')}`,
    }));
    h.prisma.userAlertsContact.findMany
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce([{ userId: 'u9999' }]);
    expect(await notifyAlertsContactChanges()).toBe(501);
    expect(h.prisma.userAlertsContact.findMany.mock.calls[1][0]).toMatchObject({
      cursor: { userId: 'u0499' },
      skip: 1,
    });
  });
});
