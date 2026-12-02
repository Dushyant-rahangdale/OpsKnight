import { defineV2Route } from '@/lib/api-v2';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';
import { REPORT_METRIC_CATALOG } from '@/lib/api-v2/report-query';
import { CATALOG, FAMILIES, VIZ_FOR_SHAPE } from '@/lib/reports/catalog';
import { canSeeAccess } from '@/lib/reports/resolve';

export const GET = defineV2Route({
  action: AUTHORIZATION_ACTIONS.REPORT_READ,
  handler: async ({ actor }) => ({
    data: {
      // Keys for POST /reports/query and report exports.
      metrics: REPORT_METRIC_CATALOG,
      dimensions: ['serviceId'],
      windowDays: { min: 1, max: 90, default: 30 },
      // Metrics a dashboard widget can show (metricKey on /dashboards widgets), for this caller.
      dashboardMetrics: CATALOG.filter(entry => canSeeAccess(actor, entry.access)).map(entry => ({
        key: entry.id,
        label: entry.label,
        description: entry.description,
        unit: entry.unit,
        better: entry.better,
        family: entry.family,
        shape: entry.shape,
        visualizations: VIZ_FOR_SHAPE[entry.shape],
        defaultSize: entry.size,
      })),
      families: FAMILIES,
      grid: { columns: 12, rowHeightPx: 80 },
    },
  }),
});
