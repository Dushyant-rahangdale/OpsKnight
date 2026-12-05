import Link from 'next/link';
import { getCurrentAuthorizationActor, getUserPermissions } from '@/lib/rbac';
import { isAdministratorRole } from '@/lib/authorization';
import { loadTemplateEditorOptions } from '@/lib/incidents/template-editor-options';
import { getAllTemplates } from '../template-actions';
import { PageHeader } from '@/components/patterns';
import TemplatesListClient from '@/components/incident/TemplatesListClient';
import { Button } from '@/components/ui/shadcn/button';
import { LayoutTemplate, Plus } from 'lucide-react';
import { requirePageAccess } from '@/lib/access/server';

export const revalidate = 0;

export default async function TemplatesPage() {
  await requirePageAccess('/incidents/templates');
  const permissions = await getUserPermissions();
  const canManageTemplates = permissions.isResponderOrAbove;
  const isAdmin = isAdministratorRole(permissions.role);

  const [templates, { services, users }] = await Promise.all([
    getAllTemplates(permissions.id, isAdmin),
    canManageTemplates
      ? getCurrentAuthorizationActor().then(loadTemplateEditorOptions)
      : Promise.resolve({ services: [], users: [] }),
  ]);

  const totalCount = templates.length;
  const highUrgencyCount = templates.filter(t => t.defaultUrgency === 'HIGH').length;
  const publicCount = templates.filter(t => t.isPublic).length;
  const servicesCount = new Set(templates.map(t => t.defaultServiceId).filter(Boolean)).size;

  return (
    <div className="w-full space-y-5">
      <PageHeader
        eyebrow="Incident management"
        title="Incident Templates"
        description="Standardize triage with pre-configured titles, severities, services, and responder roles."
        icon={LayoutTemplate}
        breadcrumbs={[{ label: 'Incidents', href: '/incidents' }, { label: 'Templates' }]}
        stats={[
          { label: 'Total', value: totalCount },
          {
            label: 'High Urgency',
            value: highUrgencyCount,
            valueClassName: highUrgencyCount > 0 ? 'text-rose-400' : undefined,
          },
          {
            label: 'Public',
            value: publicCount,
            valueClassName: publicCount > 0 ? 'text-emerald-400' : undefined,
          },
          { label: 'Services Linked', value: servicesCount },
        ]}
        primaryAction={
          canManageTemplates ? (
            <Button
              asChild
              size="sm"
              className="bg-zinc-100 font-semibold text-zinc-950 shadow-2xs hover:bg-white dark:bg-zinc-200 dark:text-zinc-950 dark:hover:bg-zinc-100"
            >
              <Link href="/incidents/templates/create">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Create Template
              </Link>
            </Button>
          ) : undefined
        }
      />

      <TemplatesListClient
        templates={templates}
        services={services}
        users={users}
        currentUserId={permissions.id}
        canManageTemplates={canManageTemplates}
        isAdmin={isAdmin}
      />
    </div>
  );
}
