import { redirect } from 'next/navigation';
import { requirePageAccess } from '@/lib/access/server';

export default async function NewExecutiveDashboardRedirect() {
  await requirePageAccess('/reports/executive/new');
  redirect('/reports/dashboards');
}
