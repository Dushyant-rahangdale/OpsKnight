import { z } from 'zod/v3';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { AppError } from '@/lib/errors';
import type { Prisma } from '@prisma/client';
import { resolveMetricKey, vizAllowed, VIZ_FOR_SHAPE } from '@/lib/reports/catalog';

/** Widget types from before the metric catalog; still accepted and mapped to a visualisation. */
const LEGACY_WIDGET_TYPES = ['metric', 'chart', 'table', 'gauge', 'insights'] as const;
import { METRICS_VERSION, widgetConfigSchema } from '@/lib/reports/dashboard-model';

const position = z
  .object({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    w: z.number().int().min(1).max(12),
    h: z.number().int().min(1).max(12),
  })
  .strict();

export const DashboardWidgetV2Schema = z
  .object({
    widgetType: z.string().trim().min(1).max(100),
    metricKey: z.string().trim().min(1).max(100),
    widgetDefinitionId: z.string().max(100).nullish(),
    title: z.string().max(200).nullish(),
    position: position.default({ x: 0, y: 0, w: 3, h: 2 }),
    config: z.record(z.unknown()).default({}),
  })
  .strict()
  .superRefine((widget, context) => {
    // metricKey is a report catalog id (GET /reports/catalog); pre-catalog keys still map.
    const resolved = resolveMetricKey(widget.metricKey, widget.config);
    if (!resolved) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['metricKey'],
        message: 'metricKey must be a metric from the report catalog.',
      });
    } else if (
      !(LEGACY_WIDGET_TYPES as readonly string[]).includes(widget.widgetType) &&
      !vizAllowed(resolved.entry, widget.widgetType)
    ) {
      // widgetType is a visualisation the metric supports (or a pre-catalog widget type).
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['widgetType'],
        message: `widgetType must be one of: ${VIZ_FOR_SHAPE[resolved.entry.shape].join(', ')}.`,
      });
    }
    if (widget.position.x + widget.position.w > 12) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['position'],
        message: 'The widget must fit in the 12-column grid.',
      });
    }
  });

const base = {
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).nullish(),
  visibility: z.enum(['PRIVATE', 'TEAM', 'PUBLIC']),
  teamId: z.string().min(1).nullish(),
  widgets: z.array(DashboardWidgetV2Schema).max(50),
};

export const DashboardCreateV2Schema = z
  .object({
    ...base,
    visibility: base.visibility.default('PRIVATE'),
    widgets: base.widgets.default([]),
    templateId: z.string().min(1).optional(),
    sourceTemplate: z.string().max(100).optional(),
  })
  .strict();

export const DashboardUpdateV2Schema = z
  .object({
    name: base.name.optional(),
    description: base.description.optional(),
    visibility: base.visibility.optional(),
    teamId: base.teamId.optional(),
    widgets: base.widgets.optional(),
    layout: z
      .object({
        columns: z.number().int().min(1).max(12),
        rowHeight: z.number().int().min(20).max(1000),
      })
      .strict()
      .optional(),
    config: z
      .object({
        /** Analytics query string for the dashboard filters, e.g. "range=7d&team=abc". */
        filters: z.string().max(2000).optional(),
        refreshSeconds: z.number().int().min(0).max(3600).optional(),
        /** Deprecated: days; mapped onto filters. */
        timeRange: z.number().int().min(1).max(90).optional(),
        /** Deprecated: use refreshSeconds. */
        refreshInterval: z.number().int().min(10).max(3600).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(value => Object.keys(value).length > 0, 'At least one field is required.');

export const DashboardListV2Schema = z
  .object({
    limit: z.string().optional(),
    cursor: z.string().optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const DashboardIdV2Schema = z.object({ id: z.string().min(1) });

export function dashboardReadWhere(actor: AuthorizationActor): Prisma.DashboardWhereInput {
  return {
    OR: [
      { userId: actor.id },
      { visibility: 'PUBLIC' },
      { isTemplate: true },
      { visibility: 'TEAM', team: { members: { some: { userId: actor.id } } } },
    ],
  };
}

export async function requireCurrentDashboardTeamMembership(
  db: Prisma.TransactionClient,
  actorId: string,
  teamId: string | null
) {
  if (!teamId) return;
  const member = await db.teamMember.findUnique({
    where: { userId_teamId: { userId: actorId, teamId } },
    select: { id: true },
  });
  if (!member) {
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'Team dashboard access denied.',
    });
  }
}

export function assertDashboardTeam(
  actor: AuthorizationActor,
  visibility: 'PRIVATE' | 'TEAM' | 'PUBLIC',
  teamId: string | null | undefined
): string | null {
  if (visibility === 'TEAM') {
    if (!teamId || !actor.teamIds.includes(teamId)) {
      throw new AppError({
        code: 'AUTHORIZATION_DENIED',
        userMessage: 'Team dashboard access denied.',
      });
    }
    return teamId;
  }
  if (teamId) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage: 'Only team dashboards can specify a team.',
    });
  }
  return null;
}

/**
 * A widget sent with a pre-catalog metric key comes from a client written for the old 4-column
 * grid of 120px rows; place it on the 12-column grid of 80px rows (as the migration did). Widgets
 * sent with catalog keys are already on the 12-column grid, so a read-modify-write never rescales.
 */
function legacyGridPosition(position: { x: number; y: number; w: number; h: number }) {
  const w = Math.min(12, Math.max(1, position.w) * 3);
  return {
    x: Math.min(12 - w, Math.max(0, position.x) * 3),
    y: Math.max(0, position.y) * 2,
    w,
    h: Math.min(12, Math.max(2, Math.round(position.h * 1.5))),
  };
}

/** Stores a widget under its catalog id; a pre-catalog key keeps its closest visualisation. */
export function dashboardWidgetCreate(widget: z.infer<typeof DashboardWidgetV2Schema>) {
  const resolved = resolveMetricKey(widget.metricKey, widget.config)!;
  const parsed = widgetConfigSchema.safeParse(widget.config);
  const config = parsed.success ? parsed.data : {};
  if (!config.viz && resolved.viz) config.viz = resolved.viz;
  if (!config.viz && vizAllowed(resolved.entry, widget.widgetType)) config.viz = widget.widgetType;
  return {
    widgetType: config.viz ?? widget.widgetType,
    metricKey: resolved.entry.id,
    widgetDefinitionId: null,
    title: widget.title ?? null,
    position: (widget.metricKey === resolved.entry.id
      ? widget.position
      : legacyGridPosition(widget.position)) as Prisma.InputJsonValue,
    config: config as Prisma.InputJsonValue,
  };
}

/** Dashboard config written by the v2 API, merged over what is stored. */
export function dashboardConfigFromV2(
  stored: unknown,
  input?: {
    filters?: string;
    refreshSeconds?: number;
    timeRange?: number;
    refreshInterval?: number;
  }
): Prisma.InputJsonValue {
  const base =
    stored && typeof stored === 'object' && !Array.isArray(stored)
      ? { ...(stored as Record<string, unknown>) }
      : {};
  delete base.timeRange;
  delete base.refreshInterval;
  const range = input?.timeRange
    ? input.timeRange <= 1
      ? '24h'
      : input.timeRange <= 7
        ? '7d'
        : input.timeRange <= 30
          ? '30d'
          : '90d'
    : null;
  return {
    ...base,
    metricsVersion: METRICS_VERSION,
    ...(input?.filters !== undefined
      ? { filters: input.filters }
      : range
        ? { filters: `range=${range}` }
        : {}),
    ...(input?.refreshSeconds !== undefined
      ? { refreshSeconds: input.refreshSeconds }
      : input?.refreshInterval !== undefined
        ? { refreshSeconds: input.refreshInterval }
        : {}),
  } as Prisma.InputJsonValue;
}
