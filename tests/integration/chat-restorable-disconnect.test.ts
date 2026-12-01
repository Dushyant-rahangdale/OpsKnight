import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { testPrisma as db, resetDatabase } from '../helpers/test-db';
import {
  purgeDisconnectedSlackIntegrations,
  restoreSlackIntegration,
  softDisconnectSlackIntegration,
  SLACK_RESTORE_WINDOW_MS,
} from '@/lib/slack/disconnect';
import {
  disconnectMicrosoftTeamsIntegration,
  purgeDisconnectedMicrosoftTeams,
  restoreMicrosoftTeamsIntegration,
  TEAMS_RESTORE_WINDOW_MS,
} from '@/lib/microsoft-teams/lifecycle';

vi.mock('@/lib/microsoft-teams/client', () => ({ clearMicrosoftTeamsTokenCaches: vi.fn() }));

beforeEach(async () => {
  await resetDatabase();
}, 30_000);
afterAll(async () => {
  await db.$disconnect();
});

async function admin() {
  return db.user.create({ data: { name: 'Admin', email: 'admin@chat.test', role: 'ADMIN' } });
}

it('a disconnected Slack workspace comes back with its service links, until the window ends', async () => {
  const user = await admin();
  const integration = await db.slackIntegration.create({
    data: {
      workspaceId: 'T1',
      workspaceName: 'Acme',
      botToken: 'enc',
      scopes: [],
      installedBy: user.id,
    },
  });
  const service = await db.service.create({
    data: { name: 'API', slackIntegrationId: integration.id },
  });

  await db.$transaction(tx => softDisconnectSlackIntegration(tx, integration.id));
  expect(
    await db.slackIntegration.findUniqueOrThrow({ where: { id: integration.id } })
  ).toMatchObject({ enabled: false, restoreServiceIds: [service.id] });
  expect(
    (await db.service.findUniqueOrThrow({ where: { id: service.id } })).slackIntegrationId
  ).toBeNull();

  expect(await restoreSlackIntegration(integration.id)).toBe(true);
  expect(
    await db.slackIntegration.findUniqueOrThrow({ where: { id: integration.id } })
  ).toMatchObject({ enabled: true, disconnectedAt: null, restoreServiceIds: [] });
  expect(
    (await db.service.findUniqueOrThrow({ where: { id: service.id } })).slackIntegrationId
  ).toBe(integration.id);

  await db.$transaction(tx => softDisconnectSlackIntegration(tx, integration.id));
  const later = new Date(Date.now() + SLACK_RESTORE_WINDOW_MS + 1000);
  expect(await restoreSlackIntegration(integration.id, later)).toBe(false);
  expect(await purgeDisconnectedSlackIntegrations(later)).toBe(1);
  expect(await db.slackIntegration.count()).toBe(0);
});

it('a disconnected Teams integration is restored with its flags and service routing', async () => {
  const user = await admin();
  await db.microsoftTeamsConfig.create({
    data: { clientId: 'c', clientSecret: 's', enabled: true, interactiveEnabled: true },
  });
  const service = await db.service.create({
    data: { name: 'API', serviceNotificationChannels: ['MICROSOFT_TEAMS'] },
  });
  await db.microsoftTeamsDestination.create({
    data: {
      serviceId: service.id,
      tenantId: 't',
      teamId: 'team',
      channelId: 'ch',
      interactiveEnabled: true,
    },
  });

  await disconnectMicrosoftTeamsIntegration(user.id, { deleteConfig: false });
  expect((await db.microsoftTeamsConfig.findFirstOrThrow()).enabled).toBe(false);
  expect(
    (await db.service.findUniqueOrThrow({ where: { id: service.id } })).serviceNotificationChannels
  ).toEqual([]);

  expect(await restoreMicrosoftTeamsIntegration(user.id)).toBe(true);
  expect(await db.microsoftTeamsConfig.findFirstOrThrow()).toMatchObject({
    enabled: true,
    interactiveEnabled: true,
    disconnectedAt: null,
  });
  expect(await db.microsoftTeamsDestination.findFirstOrThrow()).toMatchObject({
    enabled: true,
    interactiveEnabled: true,
  });
  expect(
    (await db.service.findUniqueOrThrow({ where: { id: service.id } })).serviceNotificationChannels
  ).toEqual(['MICROSOFT_TEAMS']);

  await disconnectMicrosoftTeamsIntegration(user.id, { deleteConfig: false });
  expect(
    await purgeDisconnectedMicrosoftTeams(new Date(Date.now() + TEAMS_RESTORE_WINDOW_MS + 1000))
  ).toBe(true);
  expect(await db.microsoftTeamsConfig.count()).toBe(0);
  expect(await db.microsoftTeamsDestination.count()).toBe(0);
});
