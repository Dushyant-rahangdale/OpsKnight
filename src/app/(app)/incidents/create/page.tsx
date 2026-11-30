import { redirect } from 'next/navigation';
import { getUserPermissions } from '@/lib/rbac';
import { requirePageAccess } from '@/lib/access/server';

export const dynamic = 'force-dynamic';

export default async function CreateIncidentPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string; serviceId?: string }>;
}) {
  await requirePageAccess('/incidents/create');
  await getUserPermissions();

  const params = await searchParams;
  // The incident list opens the create modal from these (see IncidentCreationModalProvider).
  const targetParams = new URLSearchParams({ create: '1' });
  if (params.template) targetParams.set('createTemplateId', params.template);
  if (params.serviceId) targetParams.set('createServiceId', params.serviceId);

  redirect(`/incidents?${targetParams.toString()}`);
}
