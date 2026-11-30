import { describe, expect, it, vi } from 'vitest';

const deliveredAt = new Date('2026-11-01T10:00:00Z');

vi.mock('@/lib/prisma', () => ({
  default: {
    externalOperation: { findFirst: async () => null, findMany: async () => [] },
    notification: {
      findFirst: async () => ({ createdAt: deliveredAt, errorMsg: null, status: 'DELIVERED' }),
    },
    microsoftTeamsInstallation: { findMany: async () => [] },
  },
}));
vi.mock('@/lib/microsoft-teams/capabilities', () => ({
  getMicrosoftTeamsCapabilities: async () => null,
}));

describe('getMicrosoftTeamsHealth notification fallback', () => {
  it('counts a DELIVERED Teams notification as the last success', async () => {
    const { getMicrosoftTeamsHealth } = await import('@/lib/microsoft-teams/health');
    const health = await getMicrosoftTeamsHealth();
    expect(health.lastSuccessAt).toBe(deliveredAt.toISOString());
  });
});
