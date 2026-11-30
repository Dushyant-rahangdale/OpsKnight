import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { testPrisma as db, resetDatabase } from '../helpers/test-db';

vi.mock('@/lib/rbac', () => ({
  assertCanModifyService: vi.fn(async () => undefined),
  getCurrentUser: vi.fn(async () => null),
}));
vi.mock('@/lib/microsoft-teams/client', () => ({
  clearMicrosoftTeamsTokenCaches: vi.fn(),
  listMicrosoftTeamsChannelsForDiscovery: vi.fn(async () => ({
    channels: ['c1', 'c2', 'c3', 'c4', 'c5'].map(id => ({ id, displayName: id })),
  })),
}));

vi.mock('@/lib/microsoft-teams/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/microsoft-teams/auth')>()),
  getMicrosoftTeamsConfig: vi.fn(async () => ({ config: { tenantId: 'tn' } })),
}));

import { POST } from '@/app/api/microsoft-teams/destinations/route';

beforeEach(async () => {
  await resetDatabase();
});
afterAll(async () => {
  await db.$disconnect();
});

const link = (serviceId: string, channelId: string) =>
  POST(
    new NextRequest('https://ops.test/api/microsoft-teams/destinations', {
      method: 'POST',
      body: JSON.stringify({ serviceId, tenantId: 'tn', teamId: 'team', channelId }),
    })
  );

it('concurrent links never exceed the 3-channel cap or create two war-room owners', async () => {
  await db.microsoftTeamsConfig.create({
    data: { clientId: 'c', clientSecret: 's', tenantId: 'tn', enabled: true },
  });
  await db.microsoftTeamsInstallation.create({ data: { tenantId: 'tn', teamId: 'team' } });
  const service = await db.service.create({
    data: { name: 'API', serviceNotificationChannels: ['MICROSOFT_TEAMS'] },
  });

  await Promise.all(['c1', 'c2', 'c3', 'c4', 'c5'].map(channel => link(service.id, channel)));

  const enabled = await db.microsoftTeamsDestination.findMany({
    where: { serviceId: service.id, enabled: true },
  });
  expect(enabled.length).toBeLessThanOrEqual(3);
  expect(enabled.filter(d => d.warRoomEnabled)).toHaveLength(1);
});
