import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { Prisma } from '@prisma/client';
import { z } from 'zod/v3';
import { logAudit } from '@/lib/audit';
import { guardLegacyDashboardApi } from '@/lib/dashboard/legacy-api-guard';
import { DashboardWidgetV2Schema, dashboardConfigFromV2, dashboardWidgetCreate } from '@/lib/api-v2/dashboards';

const UpdateDashboardSchema = z.object({
  name: z.string().min(1).max(200).trim().optional(),
  description: z.string().max(2000).nullish(),
  visibility: z.enum(['PRIVATE', 'TEAM', 'PUBLIC']).optional(),
  teamId: z.string().nullish(),
  layout: z.record(z.unknown()).optional(),
  config: z
    .object({
      filters: z.string().max(2000).optional(),
      refreshSeconds: z.number().int().min(0).max(3600).optional(),
      timeRange: z.number().int().min(1).max(90).optional(),
      refreshInterval: z.number().int().min(10).max(3600).optional(),
    })
    .strip()
    .optional(),
  // Same rules as API v2: catalog metric keys (old keys still map) on the 12-column grid.
  widgets: z
    .array(DashboardWidgetV2Schema)
    .max(40, 'Maximum 40 widgets per dashboard')
    .optional(),
});

export const dynamic = 'force-dynamic';

/**
 * Single Dashboard API - GET, PUT, DELETE operations
 */

// GET: Fetch single dashboard with widgets
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await getServerSession(await getAuthOptions());
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const guard = await guardLegacyDashboardApi('read');
    if ('response' in guard) return guard.response;

    const dashboard = await prisma.dashboard.findUnique({
      where: { id },
      include: {
        widgets: { orderBy: { createdAt: 'asc' } },
        user: { select: { name: true, email: true } },
        team: { select: { id: true, name: true } },
      },
    });

    if (!dashboard) {
      return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
    }

    // Check access permissions
    const user = await prisma.user.findUnique({
      where: { email: session.user.email },
      select: { id: true, teamMemberships: { select: { teamId: true } } },
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const isOwner = dashboard.userId === user.id;
    // Same rule as the app and API v2 (dashboardReadWhere): a team member sees TEAM dashboards only.
    const isTeamMember =
      dashboard.visibility === 'TEAM' &&
      dashboard.teamId !== null &&
      user.teamMemberships.some(m => m.teamId === dashboard.teamId);
    const isPublicOrTemplate = dashboard.visibility === 'PUBLIC' || dashboard.isTemplate;

    if (!isOwner && !isTeamMember && !isPublicOrTemplate) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    return NextResponse.json({
      success: true,
      dashboard,
      permissions: {
        canEdit: isOwner,
        canDelete: isOwner,
        canShare: isOwner,
      },
    });
  } catch (error) {
    logger.error('api.dashboard.get.error', {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Failed to fetch dashboard' }, { status: 500 });
  }
}

// PUT: Update dashboard
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let expectedUpdatedAt: Date | undefined;
  try {
    const { id } = await params;
    const session = await getServerSession(await getAuthOptions());
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const guard = await guardLegacyDashboardApi('write');
    if ('response' in guard) return guard.response;

    const user = await prisma.user.findUnique({
      where: { email: session.user.email },
      select: { id: true, teamMemberships: { select: { teamId: true } } },
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Check ownership
    const existing = await prisma.dashboard.findUnique({
      where: { id },
      select: { userId: true, visibility: true, teamId: true, config: true },
    });

    if (!existing) {
      return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
    }

    // Optional optimistic concurrency: If-Match carries the updatedAt the client last saw.
    const ifMatch = request.headers.get('if-match');
    expectedUpdatedAt = ifMatch ? new Date(ifMatch.replace(/^(W\/)?"|"$/g, '')) : undefined;
    if (expectedUpdatedAt && Number.isNaN(expectedUpdatedAt.getTime())) {
      return NextResponse.json({ error: 'Invalid If-Match header' }, { status: 400 });
    }

    if (existing.userId !== user.id) {
      return NextResponse.json(
        { error: 'Access denied. You can only edit your own dashboards.' },
        { status: 403 }
      );
    }

    const body: unknown = await request.json().catch(() => undefined);
    const parseResult = UpdateDashboardSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        {
          error: 'Invalid dashboard configuration',
          details: parseResult.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }
    const { name, description, layout, config, visibility, teamId, widgets } = parseResult.data;

    const effectiveVisibility = visibility ?? existing.visibility;
    const teamIds = new Set(user.teamMemberships.map(membership => membership.teamId));
    // Sharing a private/public dashboard to TEAM without naming a team uses the owner's only team.
    const effectiveTeamId =
      teamId ?? existing.teamId ?? (teamIds.size === 1 ? [...teamIds][0] : undefined);
    if (effectiveVisibility === 'TEAM' && !effectiveTeamId && teamIds.size > 1) {
      return NextResponse.json(
        {
          error:
            'You belong to several teams. Filter the dashboard to the team to share with, then choose Team.',
        },
        { status: 400 }
      );
    }
    if (effectiveVisibility === 'TEAM') {
      if (typeof effectiveTeamId !== 'string' || !teamIds.has(effectiveTeamId)) {
        return NextResponse.json({ error: 'Team dashboard access denied' }, { status: 403 });
      }
    } else if (teamId !== undefined && teamId !== null) {
      return NextResponse.json(
        { error: 'Only team dashboards can specify a team' },
        { status: 400 }
      );
    }

    // Transaction: Update dashboard and replace widgets
    const dashboard = await prisma.$transaction(async tx => {
      // Delete existing widgets if new widgets provided
      if (widgets && Array.isArray(widgets)) {
        await tx.dashboardWidget.deleteMany({ where: { dashboardId: id } });
      }

      // Update dashboard; with If-Match, a newer saved version makes this throw P2025 and roll back.
      return tx.dashboard.update({
        where: { id, ...(expectedUpdatedAt && { updatedAt: expectedUpdatedAt }) },
        data: {
          ...(name !== undefined && { name }),
          ...(description !== undefined && { description }),
          ...(layout !== undefined && { layout: layout as Prisma.InputJsonValue }),
          ...(config !== undefined && { config: dashboardConfigFromV2(existing.config, config) }),
          ...(visibility !== undefined && { visibility }),
          ...(visibility !== undefined && {
            teamId: effectiveVisibility === 'TEAM' ? effectiveTeamId : null,
          }),
          ...(visibility === undefined && teamId !== undefined && { teamId: effectiveTeamId }),
          ...(widgets &&
            Array.isArray(widgets) && {
              widgets: {
                create: widgets.map(dashboardWidgetCreate),
              },
            }),
        } as Prisma.DashboardUncheckedUpdateInput,
        include: { widgets: { orderBy: { createdAt: 'asc' } } },
      });
    });

    await logAudit({
      action: 'dashboard.updated',
      entityType: 'DASHBOARD',
      entityId: id,
      actorId: user.id,
      source: 'API',
      details: { visibility: dashboard.visibility, teamId: dashboard.teamId },
      oldValue: { visibility: existing.visibility, teamId: existing.teamId },
    });

    return NextResponse.json({ success: true, dashboard });
  } catch (error) {
    if (
      expectedUpdatedAt &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2025'
    ) {
      return NextResponse.json(
        { error: 'This dashboard was changed elsewhere. Reload to see the latest version.' },
        { status: 412 }
      );
    }
    logger.error('api.dashboard.put.error', {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Failed to update dashboard' }, { status: 500 });
  }
}

// DELETE: Delete dashboard
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await getServerSession(await getAuthOptions());
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const guard = await guardLegacyDashboardApi('write');
    if ('response' in guard) return guard.response;

    const user = await prisma.user.findUnique({
      where: { email: session.user.email },
      select: { id: true },
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Check ownership
    const existing = await prisma.dashboard.findUnique({
      where: { id },
      select: { userId: true, isTemplate: true },
    });

    if (!existing) {
      return NextResponse.json({ error: 'Dashboard not found' }, { status: 404 });
    }

    if (existing.isTemplate) {
      return NextResponse.json({ error: 'Cannot delete system templates' }, { status: 403 });
    }

    if (existing.userId !== user.id) {
      return NextResponse.json(
        { error: 'Access denied. You can only delete your own dashboards.' },
        { status: 403 }
      );
    }

    await prisma.dashboard.delete({ where: { id } });
    await logAudit({
      action: 'dashboard.deleted',
      entityType: 'DASHBOARD',
      entityId: id,
      actorId: user.id,
      source: 'API',
    });

    return NextResponse.json({ success: true, message: 'Dashboard deleted' });
  } catch (error) {
    logger.error('api.dashboard.delete.error', {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Failed to delete dashboard' }, { status: 500 });
  }
}
