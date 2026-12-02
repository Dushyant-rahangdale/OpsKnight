import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonApiError, jsonApiOk, jsonError } from '@/lib/api-response';
import { CAPABILITIES } from '@/lib/authorization';
import { logger } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';
import { assertCapability, getCurrentAuthorizationActor } from '@/lib/rbac';
import { MAX_WIDGETS, widgetConfigSchema } from '@/lib/reports/dashboard-model';
import { resolveWidgets } from '@/lib/reports/resolve';
import { getUserTimeZone } from '@/lib/timezone';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  /** Dashboard-wide filters as an analytics query string. */
  filters: z.string().max(2000).default(''),
  widgets: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        metricKey: z.string().min(1).max(64),
        config: widgetConfigSchema.default({}),
      })
    )
    .min(1)
    .max(MAX_WIDGETS),
});

/**
 * Values for dashboard widgets, resolved as the signed-in person. The builder and viewer
 * post the widgets on screen; each result is independent, so one failing widget shows its
 * own error and the rest still render.
 */
export async function POST(request: NextRequest) {
  let user: Awaited<ReturnType<typeof assertCapability>>;
  let actor: Awaited<ReturnType<typeof getCurrentAuthorizationActor>>;
  try {
    user = await assertCapability(CAPABILITIES.REPORT_READ);
    actor = await getCurrentAuthorizationActor();
  } catch (error) {
    return jsonApiError(error);
  }

  const rate = await checkRateLimit(`api:reports:widgets:${actor.id}`, 240, 60_000);
  if (!rate.allowed) {
    return jsonError('Rate limit exceeded', 429, {
      retryAfter: Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000)),
    });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('Invalid widget request', 400);

  try {
    const results = await resolveWidgets(
      actor,
      parsed.data.filters,
      parsed.data.widgets,
      getUserTimeZone(user)
    );
    return jsonApiOk({ results }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    logger.error('reports.widget_data_failed', { error });
    return jsonApiError(error);
  }
}
