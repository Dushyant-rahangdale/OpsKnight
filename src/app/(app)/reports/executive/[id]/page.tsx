import { redirect } from 'next/navigation';
import { requirePageAccess } from '@/lib/access/server';
import { parseAnalyticsParams, toAnalyticsSearchParams } from '@/lib/analytics/params';

/** Old executive dashboard link: window, teamId and serviceId map onto the analytics filters. */
export default async function ExecutiveDashboardRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/reports/executive/[id]');
  const [{ id }, raw] = await Promise.all([params, searchParams]);
  // Old links used window=<days>, teamId and serviceId; map them onto the analytics filters and
  // drop anything else, so a link without them opens the dashboard's saved filters.
  const raw2 = raw ?? {};
  const one = (key: string) => {
    // eslint-disable-next-line security/detect-object-injection -- fixed keys
    const value = raw2[key];
    return typeof value === 'string' ? value : undefined;
  };
  const filters = parseAnalyticsParams({
    window: one('window') ?? one('range'),
    team: one('teamId') ?? one('team'),
    service: one('serviceId') ?? one('service'),
  });
  const search =
    one('window') ||
    one('range') ||
    one('teamId') ||
    one('team') ||
    one('serviceId') ||
    one('service')
      ? toAnalyticsSearchParams(filters).toString() || `range=${filters.range}`
      : '';
  redirect(`/reports/dashboards/${encodeURIComponent(id)}${search ? `?${search}` : ''}`);
}
