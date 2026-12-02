import { NextRequest, NextResponse } from 'next/server';
import { isAppError } from '@/lib/errors/app-error';
import { assertAdmin } from '@/lib/rbac';
import { invalidateRollups } from '@/lib/metric-rollup';
import { logger } from '@/lib/logger';
import { parseUtcDay } from '@/lib/utc-day';

export const dynamic = 'force-dynamic';

/**
 * Admin-only rollup invalidation (delete in a date range).
 *
 * Use case: a rollup-gen bug was fixed and historical rollups need
 * to be regenerated. Run DELETE first, then the self-healing cron
 * (or a POST /backfill call) re-creates them with the fixed logic.
 *
 * Query params:
 *   - fromDate    YYYY-MM-DD (required)
 *   - toDate      YYYY-MM-DD (required)
 *   - serviceId   optional; omit for all services
 *
 * Returns: { deleted: <count> }
 */
export async function DELETE(req: NextRequest) {
  try {
    await assertAdmin();
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unauthorized' },
      // 401 when signed out, 403 when signed in without admin access.
      { status: isAppError(err) ? err.status : 403 }
    );
  }

  const { searchParams } = new URL(req.url);
  const fromDateStr = searchParams.get('fromDate');
  const toDateStr = searchParams.get('toDate');
  const serviceId = searchParams.get('serviceId') ?? undefined;

  if (!fromDateStr || !toDateStr) {
    return NextResponse.json(
      { error: 'fromDate and toDate (YYYY-MM-DD) are required' },
      { status: 400 }
    );
  }

  const fromDate = parseUtcDay(fromDateStr);
  const toDate = parseUtcDay(toDateStr);
  if (!fromDate || !toDate) {
    return NextResponse.json({ error: 'Invalid date format; use YYYY-MM-DD' }, { status: 400 });
  }
  if (fromDate > toDate) {
    return NextResponse.json({ error: 'fromDate must be <= toDate' }, { status: 400 });
  }
  // Same per-call cap as backfill, so one call cannot wipe years of rollups.
  const maxDays = 366;
  const dayCount = Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000) + 1;
  if (dayCount > maxDays) {
    return NextResponse.json(
      {
        error: `Range exceeds ${maxDays} days; chunk into multiple calls`,
        requestedDays: dayCount,
        maxDays,
      },
      { status: 400 }
    );
  }

  try {
    const deleted = await invalidateRollups(fromDate, toDate, serviceId);
    return NextResponse.json({
      deleted,
      fromDate: fromDateStr,
      toDate: toDateStr,
      serviceId: serviceId ?? null,
    });
  } catch (err) {
    logger.error('[Admin] Rollup invalidate failed', {
      fromDate: fromDateStr,
      toDate: toDateStr,
      serviceId,
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ error: 'Invalidate failed' }, { status: 500 });
  }
}
