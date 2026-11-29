import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';

/** How long a disconnected Slack workspace can be restored before it is removed for good. */
export const SLACK_RESTORE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Turns a Slack workspace off without losing it: services are unbound (and remembered), channel
 * destinations and the encrypted token are kept, and Restore brings everything back until the
 * undo window ends. Every Slack read already ignores a disabled workspace.
 */
export async function softDisconnectSlackIntegration(
  tx: Prisma.TransactionClient,
  integrationId: string,
  now: Date = new Date()
): Promise<void> {
  const bound = await tx.service.findMany({
    where: { slackIntegrationId: integrationId },
    select: { id: true },
  });
  await tx.service.updateMany({
    where: { slackIntegrationId: integrationId },
    data: { slackIntegrationId: null },
  });
  await tx.slackIntegration.update({
    where: { id: integrationId },
    data: {
      enabled: false,
      disconnectedAt: now,
      restoreServiceIds: bound.map(service => service.id),
    },
  });
}

/**
 * Undoes a disconnect inside the window. Services that were bound get their workspace back unless
 * someone has bound them to another one since. Returns false when there is nothing to restore.
 */
export async function restoreSlackIntegration(
  integrationId: string,
  now: Date = new Date()
): Promise<boolean> {
  return prisma.$transaction(async tx => {
    const integration = await tx.slackIntegration.findFirst({
      where: {
        id: integrationId,
        disconnectedAt: { gt: new Date(now.getTime() - SLACK_RESTORE_WINDOW_MS) },
      },
      select: { id: true, restoreServiceIds: true },
    });
    if (!integration) return false;
    await tx.service.updateMany({
      where: { id: { in: integration.restoreServiceIds }, slackIntegrationId: null },
      data: { slackIntegrationId: integration.id },
    });
    await tx.slackIntegration.update({
      where: { id: integration.id },
      data: { enabled: true, disconnectedAt: null, restoreServiceIds: [] },
    });
    return true;
  });
}

/** Removes disconnected workspaces whose undo window has ended, with their destinations. */
export async function purgeDisconnectedSlackIntegrations(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.slackIntegration.deleteMany({
    where: { disconnectedAt: { lte: new Date(now.getTime() - SLACK_RESTORE_WINDOW_MS) } },
  });
  return count;
}
