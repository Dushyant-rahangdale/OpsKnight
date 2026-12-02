import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import DashboardWorkspace from '@/components/reports/DashboardWorkspace';
import { requirePageAccess } from '@/lib/access/server';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';
import { canonicalFilters, getDashboard } from '@/lib/reports/dashboards';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { isShareLinksEnabled, listShareLinks } from '@/lib/reports/share-links';
import { listSchedules } from '@/lib/reports/schedules';
import { filterQuery, loadWorkspaceContext, redirectToSavedFilters } from '../load';

export const dynamic = 'force-dynamic';

/** One access-checked read per request, shared by the tab title and the page. */
const loadDashboard = cache(async (id: string) => {
  const actor = await getCurrentAuthorizationActor();
  return { actor, dashboard: await getDashboard(actor, id) };
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  try {
    const { actor, dashboard } = await loadDashboard((await params).id);
    // The name only for someone who may read reports and this dashboard; the page itself still gates access.
    if (dashboard && actorHasCapability(actor, CAPABILITIES.REPORT_READ)) {
      return { title: `${dashboard.name} | OpsKnight` };
    }
  } catch {
    // Signed out (or no actor): the generic title, so the page's own guard can redirect to /login.
  }
  return { title: 'Dashboard | OpsKnight' };
}

export default async function DashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/reports/dashboards/[id]');
  const [{ id }, raw] = await Promise.all([params, searchParams]);
  const { actor, dashboard } = await loadDashboard(id);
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
