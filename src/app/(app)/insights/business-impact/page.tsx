import { redirect } from 'next/navigation';
import { requirePageAccess } from '@/lib/access/server';

/** Business impact moved under Reports. */
export default async function BusinessImpactRedirect({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/insights/business-impact');
  const raw = (await searchParams) ?? {};
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value])
      query.append(key, item);
  }
  const search = query.toString();
  redirect(search ? `/reports/business-impact?${search}` : '/reports/business-impact');
}
