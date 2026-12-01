import 'server-only';

import { z } from 'zod/v3';
import prisma from '@/lib/prisma';
import { dashboardReadWhere } from './dashboards';
import { calculateActorSLAMetrics } from '@/lib/actor-metrics';
import { serializeSlaMetrics } from '@/lib/sla';
import { AppError } from '@/lib/errors';
import { AUTHORIZATION_ACTIONS, type AuthorizationActor } from '@/lib/authorization-policy';
import { enforceV2Authorization } from '@/lib/api-v2/rbac';
import {
  MAX_WIDGETS,
  mergeFilterQuery,
  normalizeWidget,
  readDashboardConfig,
} from '@/lib/reports/dashboard-model';
import { canonicalFilters } from '@/lib/reports/dashboards';
import { resolveWidgets } from '@/lib/reports/resolve';

export const DashboardDataQueryV2Schema = z
  .object({
    days: z.coerce.number().int().min(1).max(90).optional(),
    serviceId: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export async function readDashboardData(
  actor: AuthorizationActor,
  dashboardId: string,
  query: z.infer<typeof DashboardDataQueryV2Schema>
) {
  const dashboard = await prisma.dashboard.findFirst({
    where: { id: dashboardId, AND: [dashboardReadWhere(actor)] },
    select: {
      id: true,
      config: true,
      widgets: { orderBy: { createdAt: 'asc' }, take: MAX_WIDGETS },
    },
  });
  if (!dashboard) throw new AppError({ code: 'RESOURCE_NOT_FOUND' });
  enforceV2Authorization(actor, AUTHORIZATION_ACTIONS.INCIDENT_READ);
  const configuredDays =
    dashboard.config && typeof dashboard.config === 'object' && !Array.isArray(dashboard.config)
      ? (dashboard.config as Record<string, unknown>).timeRange
      : undefined;
  const days =
    query.days ??
    (typeof configuredDays === 'number' && Number.isInteger(configuredDays)
      ? Math.max(1, Math.min(configuredDays, 90))
      : 7);
  // The dashboard page reads the owner's time zone for daily trends and after-hours counts; the
  // API must bucket the same way or the two disagree for any owner outside UTC.
  const owner = await prisma.user.findUnique({
    where: { id: actor.id },
    select: { timeZone: true },
  });
  const widgetViews = (dashboard.widgets ?? []).flatMap(widget => normalizeWidget(widget) ?? []);
  const filters = mergeFilterQuery(
    canonicalFilters(readDashboardConfig(dashboard.config).filters),
    query.days
      ? `range=${query.days <= 1 ? '24h' : query.days <= 7 ? '7d' : query.days <= 30 ? '30d' : '90d'}`
      : undefined
  );
  const scopedFilters = query.serviceId
    ? mergeFilterQuery(filters, `service=${encodeURIComponent(query.serviceId)}`)
    : filters;
  const widgets = widgetViews.length
    ? await resolveWidgets(actor, scopedFilters, widgetViews, owner?.timeZone)
    : {};
  // Deprecated: the SLA-engine aggregate, kept for API clients written before the metric catalog.
  const metrics = await calculateActorSLAMetrics(actor, {
    windowDays: days,
    ...(query.serviceId ? { serviceId: query.serviceId } : {}),
    userTimeZone: owner?.timeZone,
  });
  return {
    dashboardId: dashboard.id,
    windowDays: days,
    serviceId: query.serviceId ?? null,
    generatedAt: new Date().toISOString(),
    filters: scopedFilters,
    /** Per-widget values from the report catalog, keyed by widget id (same as the dashboard page). */
    widgets,
    metrics: serializeSlaMetrics(metrics),
  };
}
