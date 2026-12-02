import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ findUnique: vi.fn(), sendVoiceCall: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ default: { user: { findUnique: m.findUnique } } }));
vi.mock('@/lib/voice/twilio', () => ({ sendVoiceCall: m.sendVoiceCall }));
vi.mock('@/lib/notification-providers', () => ({
  getVoiceConfig: async () => ({ fromNumber: '+15550001111' }),
}));

import { sendIncidentVoice } from '@/lib/voice';

describe('sendIncidentVoice destination number', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.sendVoiceCall.mockResolvedValue({ success: true });
  });

  it('dials the E.164 form of a formatted stored number, as SMS does', async () => {
    m.findUnique.mockResolvedValue({ phoneNumber: '+1 555-123-4567' });
    await sendIncidentVoice('u1', 'i1', 'n1', 'Checkout is down');
    expect(m.sendVoiceCall.mock.calls[0][0]).toMatchObject({ to: '+15551234567' });
  });

  it('refuses a number with no country code instead of calling Twilio', async () => {
    m.findUnique.mockResolvedValue({ phoneNumber: '555-123-4567' });
    expect(await sendIncidentVoice('u1', 'i1', 'n1', 'Checkout is down')).toMatchObject({
      success: false,
      retryable: false,
    });
    expect(m.sendVoiceCall).not.toHaveBeenCalled();
  });
});
