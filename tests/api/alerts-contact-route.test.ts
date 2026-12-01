import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  session: vi.fn(),
  numbers: vi.fn(),
  user: { findUnique: vi.fn(), update: vi.fn() },
  saved: { upsert: vi.fn() },
}));

vi.mock('next-auth', () => ({ getServerSession: m.session }));
vi.mock('@/lib/auth', () => ({ getAuthOptions: async () => ({}) }));
vi.mock('@/lib/prisma', () => ({ default: { user: m.user, userAlertsContact: m.saved } }));
vi.mock('@/lib/notification-providers', () => ({
  getVoiceConfig: async () => m.numbers('VOICE'),
  getSMSConfig: async () => m.numbers('SMS'),
  getWhatsAppConfig: async () => m.numbers('WHATSAPP'),
}));

import { GET } from '@/app/api/alerts-contact/route';
import { alertsContactHash, createAlertsContactToken } from '@/lib/notifications/alerts-contact';

const request = (query = '') =>
  new NextRequest(`https://ops.example.com/api/alerts-contact${query}`);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXTAUTH_SECRET = 'route-test-secret-that-is-long-enough-for-signing';
  m.session.mockResolvedValue({ user: { id: 'user-1' } });
  m.user.findUnique.mockResolvedValue({ id: 'user-1', status: 'ACTIVE' });
  m.numbers.mockImplementation((channel: string) =>
    channel === 'WHATSAPP'
      ? { enabled: true, provider: 'twilio', whatsappNumber: 'whatsapp:+15550100002' }
      : { enabled: true, provider: 'twilio', fromNumber: '+15550100001' }
  );
});

describe('GET /api/alerts-contact', () => {
  it('serves the card to a signed-in user and records the number set they saved', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/vcard; charset=utf-8');
    expect(response.headers.get('content-disposition')).toContain('OpsKnight-Alerts.vcf');
    expect(response.headers.get('cache-control')).toContain('no-store');
    const body = await response.text();
    expect(body).toMatch(/^BEGIN:VCARD\r\n/);
    expect(body).toContain('TEL;TYPE=work,voice,text:+15550100001');
    expect(body).toContain('TEL;TYPE=work,text:+15550100002');
    const numbersHash = alertsContactHash([
      { number: '+15550100001', channels: ['VOICE', 'SMS'] },
      { number: '+15550100002', channels: ['WHATSAPP'] },
    ]);
    expect(m.saved.upsert).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      create: { userId: 'user-1', numbersHash },
      update: { numbersHash },
    });
    // The User row (and so User.revision, the rules/subscriptions ETag) is never written.
    expect(m.user.update).not.toHaveBeenCalled();
  });

  it('skips the write when the saved number set is unchanged', async () => {
    m.user.findUnique.mockResolvedValue({
      id: 'user-1',
      status: 'ACTIVE',
      alertsContact: {
        numbersHash: alertsContactHash([
          { number: '+15550100001', channels: ['VOICE', 'SMS'] },
          { number: '+15550100002', channels: ['WHATSAPP'] },
        ]),
      },
    });
    expect((await GET(request())).status).toBe(200);
    expect(m.saved.upsert).not.toHaveBeenCalled();
  });

  it('refuses an anonymous request', async () => {
    m.session.mockResolvedValue(null);
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(m.numbers).not.toHaveBeenCalled();
  });

  it('accepts a valid signed link without a session (the phone)', async () => {
    m.session.mockResolvedValue(null);
    const token = await createAlertsContactToken('user-1');
    const response = await GET(request(`?t=${encodeURIComponent(token)}`));
    expect(response.status).toBe(200);
    expect(m.session).not.toHaveBeenCalled();
  });

  it.each([
    ['a forged link', 'dXNlci0x.9999999999999.forged'],
    ['an oversized link', 'x'.repeat(300)],
  ])('refuses %s even with a session', async (_label, token) => {
    const response = await GET(request(`?t=${token}`));
    expect(response.status).toBe(401);
    expect(m.saved.upsert).not.toHaveBeenCalled();
  });

  it('refuses a link issued to a user who is no longer active', async () => {
    m.session.mockResolvedValue(null);
    m.user.findUnique.mockResolvedValue({ id: 'user-1', status: 'DISABLED' });
    const token = await createAlertsContactToken('user-1');
    expect((await GET(request(`?t=${token}`))).status).toBe(401);
  });

  it('answers 404 when no provider has a sender number (the card is hidden)', async () => {
    m.numbers.mockReturnValue({ enabled: false, provider: null });
    const response = await GET(request());
    expect(response.status).toBe(404);
    expect(m.saved.upsert).not.toHaveBeenCalled();
  });
});
