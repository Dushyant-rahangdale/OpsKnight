import { redirect } from 'next/navigation';
import { requirePageAccess } from '@/lib/access/server';

/** Analytics moved into Reports (Overview tab). Old links and bookmarks keep their filters. */
export default async function AnalyticsRedirect({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/insights');
  const raw = (await searchParams) ?? {};
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value])
      query.append(key, item);
  }
  const search = query.toString();
  redirect(search ? `/reports?${search}` : '/reports');
}
