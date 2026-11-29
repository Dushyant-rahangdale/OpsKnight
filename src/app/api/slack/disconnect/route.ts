/**
 * Disconnect Slack Integration
 * Removes Slack OAuth integration for a service or globally
 */

import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, assertAdmin } from '@/lib/rbac';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { isAppError } from '@/lib/errors';
import { jsonError } from '@/lib/api-response';
import { restoreSlackIntegration, softDisconnectSlackIntegration } from '@/lib/slack/disconnect';

export async function DELETE(request: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Only admins can disconnect integrations
    await assertAdmin();

    const { searchParams } = new URL(request.url);
    const serviceId = searchParams.get('serviceId');
    const integrationId = searchParams.get('integrationId');
    // Disconnect is undoable for SLACK_RESTORE_WINDOW_MS; `permanent=1` removes it now.
    const permanent = searchParams.get('permanent') === '1';
    const removeWorkspace = async (tx: Prisma.TransactionClient, id: string) => {
      if (!permanent) return softDisconnectSlackIntegration(tx, id);
      await tx.service.updateMany({
        where: { slackIntegrationId: id },
        data: { slackIntegrationId: null },
      });
      await tx.slackIntegration.delete({ where: { id } });
    };

    if (integrationId) {
      // Delete specific integration
      const integration = await prisma.slackIntegration.findUnique({
        where: { id: integrationId },
      });

      if (!integration) {
        return NextResponse.json({ error: 'Integration not found' }, { status: 404 });
      }

      // Check permissions (admin or service owner)
      // Find service that uses this integration
      const service = await prisma.service.findFirst({
        where: { slackIntegrationId: integrationId },
        include: { team: { include: { members: true } } },
      });

      if (service) {
        // Check if user is admin or team owner
        const isTeamOwner = service.team?.members.some(
          m => m.userId === user.id && m.role === 'OWNER'
        );

        if (!isTeamOwner && user.role !== 'ADMIN') {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }
      }

      await prisma.$transaction(tx => removeWorkspace(tx, integrationId));

      logger.info('[Slack] Integration disconnected', {
        integrationId,
        serviceId: service?.id || null,
        userId: user.id,
        permanent,
      });

      return NextResponse.json({ success: true, restorable: !permanent });
    } else if (serviceId) {
      // Delete service-specific integration
      const service = await prisma.service.findUnique({
        where: { id: serviceId },
        include: { slackIntegration: true },
      });

      if (service?.slackIntegration) {
        await prisma.service.update({
          where: { id: serviceId },
          data: { slackIntegrationId: null },
        });

        // Check if integration is used by other services
        const otherServices = await prisma.service.findFirst({
          where: {
            slackIntegrationId: service.slackIntegration.id,
            id: { not: serviceId },
          },
        });

        // Only delete integration if not used by other services
        if (!otherServices) {
          await prisma.slackIntegration.delete({
            where: { id: service.slackIntegration.id },
          });
        }
      }

      return NextResponse.json({ success: true });
    } else {
      // Disconnect the global integration (not tied to any service) — the same row
      // the Slack settings page shows, never a service-bound workspace.
      const globalIntegration = await prisma.slackIntegration.findFirst({
        // A disconnected workspace can still be removed for good (permanent=1).
        where: {
          services: { none: {} },
          restoreServiceIds: { isEmpty: true },
          ...(permanent ? {} : { disconnectedAt: null }),
        },
        orderBy: { updatedAt: 'desc' },
      });

      if (globalIntegration) {
        await prisma.$transaction(tx => removeWorkspace(tx, globalIntegration.id));

        logger.info('[Slack] Global integration disconnected', {
          integrationId: globalIntegration.id,
          userId: user.id,
          permanent,
        });

        return NextResponse.json({ success: true, restorable: !permanent });
      }

      return NextResponse.json({ error: 'No integration found to disconnect' }, { status: 404 });
    }
  } catch (caught: unknown) {
    const error = caught as Error;
    logger.error('[Slack] Disconnect error', {
      error: error.message,
      stack: error.stack,
    });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/** Undo a disconnect within the restore window. Admin only, like disconnect. */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    await assertAdmin();
    const body = z
      .object({ integrationId: z.string().min(1) })
      .safeParse(await request.json().catch(() => null));
    if (!body.success)
      return NextResponse.json({ error: 'integrationId is required' }, { status: 400 });
    if (!(await restoreSlackIntegration(body.data.integrationId))) {
      return NextResponse.json(
        {
          error:
            'Nothing to restore: the undo window has ended or it was removed. Connect Slack again.',
        },
        { status: 404 }
      );
    }
    logger.info('[Slack] Integration restored', {
      integrationId: body.data.integrationId,
      userId: user.id,
    });
    return NextResponse.json({ success: true });
  } catch (caught: unknown) {
    if (isAppError(caught)) return jsonError(caught);
    logger.error('[Slack] Restore error', {
      error: caught instanceof Error ? caught.message : String(caught),
    });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
