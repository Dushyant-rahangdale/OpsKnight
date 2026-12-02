import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import DashboardWorkspace from '@/components/reports/DashboardWorkspace';
import { requirePageAccess } from '@/lib/access/server';
import { canonicalFilters, getDashboard } from '@/lib/reports/dashboards';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { isShareLinksEnabled, listShareLinks } from '@/lib/reports/share-links';
import { listSchedules } from '@/lib/reports/schedules';
import { filterQuery, loadWorkspaceContext, redirectToSavedFilters } from '../load';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Dashboard | OpsKnight' };

export default async function DashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/reports/dashboards/[id]');
  const [{ id }, raw, actor] = await Promise.all([
    params,
    searchParams,
    getCurrentAuthorizationActor(),
  ]);
  const dashboard = await getDashboard(actor, id);
  if (!dashboard) notFound();
  const search = raw ?? {};
  redirectToSavedFilters(`/reports/dashboards/${id}`, search, dashboard.filters);
  const filters = canonicalFilters(filterQuery(search));
  const teamFilter = new URLSearchParams(filters).getAll('team');

  const [context, linksEnabled, links, schedules] = await Promise.all([
    loadWorkspaceContext(actor, teamFilter),
    isShareLinksEnabled(),
    dashboard.canEdit ? listShareLinks(actor, id) : Promise.resolve([]),
    listSchedules(actor, { dashboardId: id }),
  ]);

  return (
    <DashboardWorkspace
      dashboard={{
        id: dashboard.id,
        templateId: dashboard.templateId,
        name: dashboard.name,
        description: dashboard.description,
        visibility: dashboard.visibility,
        teamId: dashboard.teamId,
        isDefault: dashboard.isDefault,
        revision: dashboard.revision,
        ownerName: dashboard.owner.name,
        canEdit: dashboard.canEdit,
        refreshSeconds: dashboard.refreshSeconds,
        showMigrationNotice: dashboard.showMigrationNotice,
        savedFilters: dashboard.filters,
        widgets: dashboard.widgets,
      }}
      filters={filters}
      {...context}
      startEditing={search.edit === '1'}
      share={{ linksEnabled, links }}
      schedules={schedules}
      canSchedule={context.canManage}
    />
  );
}
