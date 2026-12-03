import 'server-only';

import type { DashboardVisibility, Prisma } from '@prisma/client';
import { z } from 'zod';
import { parseAnalyticsParams, toAnalyticsSearchParams } from '@/lib/analytics/params';
import { dashboardReadWhere } from '@/lib/api-v2/dashboards';
import { logAudit } from '@/lib/audit';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability, type AuthorizationActor } from '@/lib/authorization-policy';
import { AppError } from '@/lib/errors';
import prisma from '@/lib/prisma';
import {
  MAX_WIDGETS,
  METRICS_VERSION,
  normalizeWidget,
  readDashboardConfig,
  widgetInputSchema,
  widgetViz,
  type DashboardWidgetView,
  type WidgetInput,
} from './dashboard-model';

/**
 * Saved dashboards: the one place that reads and writes them. The builder (server actions),
 * the legacy /api/dashboards routes and scheduled delivery all go through here, so access
 * rules, validation and revision checks cannot differ between them.
 */

export type DashboardSummary = {
  id: string;
  name: string;
  description: string | null;
  visibility: DashboardVisibility;
  isDefault: boolean;
  widgetCount: number;
  metricKeys: string[];
  updatedAt: Date;
  owner: { id: string; name: string | null };
  mine: boolean;
};

export type DashboardDetail = {
  id: string;
  name: string;
  description: string | null;
  visibility: DashboardVisibility;
  teamId: string | null;
  isDefault: boolean;
  revision: number;
  templateId: string | null;
  owner: { id: string; name: string | null };
  canEdit: boolean;
  /** Dashboard-wide filters as a canonical analytics query string. */
  filters: string;
  refreshSeconds: number;
  /** True once, after the metric catalog migration changed this dashboard's numbers. */
  showMigrationNotice: boolean;
  widgets: DashboardWidgetView[];
  updatedAt: Date;
};

export const dashboardFieldsSchema = z.object({
  name: z.string().trim().min(1, 'Give the dashboard a name').max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  filters: z.string().max(2000).optional(),
  refreshSeconds: z.number().int().min(0).max(3600).optional(),
  widgets: z.array(widgetInputSchema).max(MAX_WIDGETS, `At most ${MAX_WIDGETS} widgets`),
});

export type DashboardFields = z.infer<typeof dashboardFieldsSchema>;

const LIST_LIMIT = 200;

/** Re-validated through the analytics parser, so stored filters are always canonical. */
export function canonicalFilters(query: string | undefined): string {
  return toAnalyticsSearchParams(parseAnalyticsParams(new URLSearchParams(query ?? ''))).toString();
}

function requireManage(actor: AuthorizationActor) {
  if (!actorHasCapability(actor, CAPABILITIES.REPORT_MANAGE)) {
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'You need permission to manage reports to change dashboards.',
    });
  }
}

const notFound = () =>
  new AppError({
    code: 'RESOURCE_NOT_FOUND',
    userMessage: 'That dashboard does not exist or is not shared with you.',
  });

async function loadOwned(actor: AuthorizationActor, id: string) {
  requireManage(actor);
  const dashboard = await prisma.dashboard.findFirst({
    where: { AND: [{ id }, dashboardReadWhere(actor)] },
    select: { id: true, userId: true, revision: true, name: true, config: true },
  });
  if (!dashboard) throw notFound();
  if (dashboard.userId !== actor.id) {
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'Only the owner can change this dashboard. Duplicate it to make your own copy.',
    });
  }
  return dashboard;
}

function widgetRows(widgets: readonly WidgetInput[]) {
  return widgets.map(widget => ({
    widgetType: widgetViz({ metricKey: widget.metricKey, config: widget.config }),
    metricKey: widget.metricKey,
    widgetDefinitionId: null,
    title: widget.title?.trim() || null,
    position: widget.position as Prisma.InputJsonValue,
    config: widget.config as Prisma.InputJsonValue,
  }));
}

export async function listDashboards(actor: AuthorizationActor): Promise<DashboardSummary[]> {
  const rows = await prisma.dashboard.findMany({
    where: { AND: [{ isTemplate: false }, dashboardReadWhere(actor)] },
    orderBy: { updatedAt: 'desc' },
    take: LIST_LIMIT,
    select: {
      id: true,
      name: true,
      description: true,
      visibility: true,
      isDefault: true,
      updatedAt: true,
      userId: true,
      user: { select: { id: true, name: true } },
      widgets: { select: { metricKey: true }, take: 60 },
    },
  });
  // Only your own default goes first; someone else's default flag means nothing to you.
  const ownDefault = (row: (typeof rows)[number]) =>
    row.isDefault && row.userId === actor.id ? 0 : 1;
  return [...rows]
    .sort((a, b) => ownDefault(a) - ownDefault(b))
    .map(row => ({
      id: row.id,
      name: row.name,
      description: row.description,
      visibility: row.visibility,
      // Default is a personal choice: someone else's default is not yours.
      isDefault: row.isDefault && row.userId === actor.id,
      widgetCount: row.widgets.length,
      metricKeys: row.widgets.map(widget => widget.metricKey),
      updatedAt: row.updatedAt,
      owner: { id: row.user.id, name: row.user.name },
      mine: row.userId === actor.id,
    }));
}

export async function getDashboard(
  actor: AuthorizationActor,
  id: string
): Promise<DashboardDetail | null> {
  const row = await prisma.dashboard.findFirst({
    where: { AND: [{ id }, dashboardReadWhere(actor)] },
    include: {
      widgets: { orderBy: { createdAt: 'asc' }, take: MAX_WIDGETS },
      user: { select: { id: true, name: true } },
    },
  });
  if (!row) return null;
  const config = readDashboardConfig(row.config);
  const widgets = row.widgets.flatMap(widget => normalizeWidget(widget) ?? []);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    visibility: row.visibility,
    teamId: row.teamId,
    isDefault: row.isDefault && row.userId === actor.id,
    revision: row.revision,
    templateId: row.templateId,
    owner: { id: row.user.id, name: row.user.name },
    canEdit: row.userId === actor.id && actorHasCapability(actor, CAPABILITIES.REPORT_MANAGE),
    filters: canonicalFilters(config.filters),
    refreshSeconds: config.refreshSeconds ?? 0,
    showMigrationNotice: config.migrationNoticeSeen === false && row.userId === actor.id,
    widgets: widgets.sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x),
    updatedAt: row.updatedAt,
  };
}

export async function createDashboard(
  actor: AuthorizationActor,
  input: DashboardFields & { templateId?: string | null }
): Promise<{ id: string }> {
  requireManage(actor);
  const fields = dashboardFieldsSchema.parse(input);
  const dashboard = await prisma.dashboard.create({
    data: {
      name: fields.name,
      description: fields.description ?? null,
      templateId: input.templateId ?? null,
      visibility: 'PRIVATE',
      userId: actor.id,
      layout: { columns: 12, rowHeight: 80 },
      config: {
        metricsVersion: METRICS_VERSION,
        filters: canonicalFilters(fields.filters),
        refreshSeconds: fields.refreshSeconds ?? 0,
      },
      widgets: { create: widgetRows(fields.widgets) },
    },
    select: { id: true },
  });
  await logAudit({
    action: 'dashboard.created',
    entityType: 'DASHBOARD',
    entityId: dashboard.id,
    actorId: actor.id,
    source: 'UI',
    details: { widgets: fields.widgets.length, templateId: input.templateId ?? null },
  });
  return dashboard;
}

/**
 * Replaces the dashboard's name, filters and widgets in one transaction (the database trigger
 * "Dashboard_bump_revision" advances the revision on every update). `expectedRevision`
 * is the revision the editor loaded; a newer saved revision means someone else saved in the
 * meantime, and the save is refused instead of silently overwriting their change.
 */
export async function saveDashboard(
  actor: AuthorizationActor,
  id: string,
  input: DashboardFields,
  expectedRevision: number | null
): Promise<{ revision: number }> {
  const current = await loadOwned(actor, id);
  const fields = dashboardFieldsSchema.parse(input);
  const config = readDashboardConfig(current.config);
  const revision = await prisma.$transaction(async tx => {
    const updated = await tx.dashboard.updateMany({
      where: { id, ...(expectedRevision === null ? {} : { revision: expectedRevision }) },
      data: {
        name: fields.name,
        description: fields.description ?? null,
        layout: { columns: 12, rowHeight: 80 },
        config: {
          ...config,
          metricsVersion: METRICS_VERSION,
          filters: canonicalFilters(fields.filters),
          refreshSeconds: fields.refreshSeconds ?? config.refreshSeconds ?? 0,
        },
      },
    });
    if (updated.count === 0) {
      throw new AppError({
        code: 'PRECONDITION_FAILED',
        userMessage: 'Someone else saved this dashboard while you were editing.',
        action: 'Reload to see their changes, or save again to overwrite them.',
      });
    }
    // Replace only the widgets the editor could have loaded (the first MAX_WIDGETS that map to a
    // metric, as getDashboard returns). Rows past the limit or with an unknown metric stay put.
    const stored = await tx.dashboardWidget.findMany({
      where: { dashboardId: id },
      orderBy: { createdAt: 'asc' },
      take: MAX_WIDGETS,
      select: { id: true, metricKey: true, title: true, position: true, config: true },
    });
    const editable = stored
      .filter(widget => normalizeWidget(widget) !== null)
      .map(widget => widget.id);
    if (editable.length) await tx.dashboardWidget.deleteMany({ where: { id: { in: editable } } });
    if (fields.widgets.length) {
      await tx.dashboardWidget.createMany({
        data: widgetRows(fields.widgets).map(row => ({ ...row, dashboardId: id })),
      });
    }
    const row = await tx.dashboard.findUniqueOrThrow({ where: { id }, select: { revision: true } });
    return row.revision;
  });
  await logAudit({
    action: 'dashboard.updated',
    entityType: 'DASHBOARD',
    entityId: id,
    actorId: actor.id,
    source: 'UI',
    details: { widgets: fields.widgets.length, revision },
  });
  return { revision };
}

export async function renameDashboard(
  actor: AuthorizationActor,
  id: string,
  name: string,
  description?: string | null
) {
  await loadOwned(actor, id);
  const parsed = dashboardFieldsSchema
    .pick({ name: true, description: true })
    .parse({ name, description });
  await prisma.dashboard.update({
    where: { id },
    data: { name: parsed.name, description: parsed.description ?? null },
  });
}

export async function duplicateDashboard(
  actor: AuthorizationActor,
  id: string
): Promise<{ id: string }> {
  requireManage(actor);
  const source = await getDashboard(actor, id);
  if (!source) throw notFound();
  return createDashboard(actor, {
    name: `${source.name} (copy)`.slice(0, 200),
    description: source.description,
    filters: source.filters,
    refreshSeconds: source.refreshSeconds,
    widgets: source.widgets.map(({ metricKey, title, position, config }) => ({
      metricKey,
      title,
      position,
      config,
    })),
    templateId: source.templateId,
  });
}

export async function deleteDashboard(actor: AuthorizationActor, id: string) {
  const dashboard = await loadOwned(actor, id);
  await prisma.dashboard.delete({ where: { id } });
  await logAudit({
    action: 'dashboard.deleted',
    entityType: 'DASHBOARD',
    entityId: id,
    actorId: actor.id,
    source: 'UI',
    details: { name: dashboard.name },
  });
}

/** Marks one of your own dashboards as your default: it is listed first in Dashboards. */
export async function setDefaultDashboard(actor: AuthorizationActor, id: string | null) {
  if (id) {
    const dashboard = await prisma.dashboard.findFirst({
      where: { AND: [{ id }, dashboardReadWhere(actor)] },
      select: { userId: true },
    });
    if (!dashboard) throw notFound();
    if (dashboard.userId !== actor.id) {
      throw new AppError({
        code: 'AUTHORIZATION_DENIED',
        userMessage: 'Duplicate a shared dashboard to make it your default.',
      });
    }
  }
  await prisma.$transaction([
    prisma.dashboard.updateMany({
      where: { userId: actor.id, isDefault: true },
      data: { isDefault: false },
    }),
    ...(id ? [prisma.dashboard.update({ where: { id }, data: { isDefault: true } })] : []),
  ]);
}

export async function setDashboardVisibility(
  actor: AuthorizationActor,
  id: string,
  visibility: DashboardVisibility,
  teamId: string | null
) {
  await loadOwned(actor, id);
  if (visibility === 'TEAM' && (!teamId || !actor.teamIds.includes(teamId))) {
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'Pick one of your own teams to share with.',
    });
  }
  await prisma.dashboard.update({
    where: { id },
    data: { visibility, teamId: visibility === 'TEAM' ? teamId : null },
  });
  await logAudit({
    action: 'dashboard.visibility_changed',
    entityType: 'DASHBOARD',
    entityId: id,
    actorId: actor.id,
    source: 'UI',
    details: { visibility, teamId: visibility === 'TEAM' ? teamId : null },
  });
}

export async function dismissMigrationNotice(actor: AuthorizationActor, id: string) {
  const dashboard = await prisma.dashboard.findFirst({
    where: { id, userId: actor.id },
    select: { config: true },
  });
  if (!dashboard) return;
  await prisma.dashboard.update({
    where: { id },
    data: { config: { ...readDashboardConfig(dashboard.config), migrationNoticeSeen: true } },
  });
}

/**
 * A saved dashboard or a ready-made one (`template:<id>`) as this person sees it: only widgets whose metric
 * they may read. Null when it does not exist or they cannot open it. For Squire and AI summaries.
 */
export async function readableDashboardView(
  actor: AuthorizationActor,
  id: string
): Promise<{
  name: string;
  filters: string;
  widgets: DashboardWidgetView[];
  href: string;
} | null> {
  const { getTemplate } = await import('./dashboard-templates');
  const { getCatalogEntry } = await import('./catalog');
  const { canSeeAccess } = await import('./resolve');
  const visible = (widget: DashboardWidgetView | null): widget is DashboardWidgetView => {
    const entry = widget && getCatalogEntry(widget.metricKey);
    return Boolean(entry && canSeeAccess(actor, entry.access));
  };
  if (id.startsWith('template:')) {
    const template = getTemplate(id.slice('template:'.length));
    if (!template) return null;
    return {
      name: template.name,
      filters: canonicalFilters(template.filters),
      widgets: template.widgets
        .map((widget, index) =>
          normalizeWidget({
            id: `t${index}`,
            metricKey: widget.metricKey,
            title: widget.title ?? null,
            position: widget.position,
            config: widget.config,
          })
        )
        .filter(visible),
      href: `/reports/dashboards/templates/${template.id}`,
    };
  }
  const dashboard = await getDashboard(actor, id);
  if (!dashboard) return null;
  return {
    name: dashboard.name,
    filters: dashboard.filters,
    widgets: dashboard.widgets.filter(visible),
    href: `/reports/dashboards/${dashboard.id}`,
  };
}
