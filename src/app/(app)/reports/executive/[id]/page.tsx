import { redirect } from 'next/navigation';
import { requirePageAccess } from '@/lib/access/server';

/** Old executive dashboard link; the window filter maps onto the analytics range. */
export default async function ExecutiveDashboardRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/reports/executive/[id]');
  const [{ id }, raw] = await Promise.all([params, searchParams]);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw ?? {})) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value])
      query.append(key, item);
  }
  const search = query.toString();
  redirect(`/reports/dashboards/${encodeURIComponent(id)}${search ? `?${search}` : ''}`);
}
