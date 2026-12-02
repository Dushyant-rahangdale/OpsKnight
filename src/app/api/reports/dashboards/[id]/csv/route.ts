import type { NextRequest } from 'next/server';
import { jsonApiError, jsonError } from '@/lib/api-response';
import { CAPABILITIES } from '@/lib/authorization';
import { logger } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';
import { assertCapability, getCurrentAuthorizationActor } from '@/lib/rbac';
import { canonicalFilters, getDashboard } from '@/lib/reports/dashboards';
import { resolveWidgets } from '@/lib/reports/resolve';
import { dashboardCsv } from '@/lib/reports/summary';
import { getUserTimeZone } from '@/lib/timezone';

export const dynamic = 'force-dynamic';

/** Every widget of a dashboard as CSV, for the signed-in person (linked from scheduled emails). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let user: Awaited<ReturnType<typeof assertCapability>>;
  let actor: Awaited<ReturnType<typeof getCurrentAuthorizationActor>>;
  try {
    // Same requirement as the Analytics CSV export.
    user = await assertCapability(CAPABILITIES.REPORT_EXPORT);
    actor = await getCurrentAuthorizationActor();
  } catch (error) {
    return jsonApiError(error);
  }
  const rate = await checkRateLimit(`api:reports:csv:${actor.id}`, 20, 60_000);
  if (!rate.allowed) return jsonError('Rate limit exceeded', 429);
  try {
    const dashboard = await getDashboard(actor, (await params).id);
    if (!dashboard) return jsonError('Not found', 404);
    const query = request.nextUrl.searchParams.toString();
    const filters = query ? canonicalFilters(query) : dashboard.filters;
    const results = await resolveWidgets(actor, filters, dashboard.widgets, getUserTimeZone(user));
    const csv = dashboardCsv(dashboard.name, dashboard.widgets, results, filters);
    const fileName =
      dashboard.name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'dashboard';
    return new Response(`﻿${csv}`, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${fileName}.csv"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    logger.error('reports.dashboard_csv_failed', { error });
    return jsonApiError(error);
  }
}
