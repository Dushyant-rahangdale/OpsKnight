import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import DashboardWorkspace from '@/components/reports/DashboardWorkspace';
import { requirePageAccess } from '@/lib/access/server';
import { getCatalogEntry } from '@/lib/reports/catalog';
import { normalizeWidget } from '@/lib/reports/dashboard-model';
import { getTemplate } from '@/lib/reports/dashboard-templates';
import { canonicalFilters } from '@/lib/reports/dashboards';
import { canSeeAccess } from '@/lib/reports/resolve';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { filterQuery, loadWorkspaceContext, redirectToSavedFilters } from '../../load';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ templateId: string }>;
}): Promise<Metadata> {
  // Ready-made dashboards are static, so naming the tab needs no data or access check.
  const template = getTemplate((await params).templateId);
  return { title: `${template?.name ?? 'Ready-made dashboard'} | OpsKnight` };
}

/** A ready-made dashboard with the viewer's own data; "Use this dashboard" copies it. */
export default async function TemplatePage({
  params,
  searchParams,
}: {
  params: Promise<{ templateId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/reports/dashboards/templates/[templateId]');
  const [{ templateId }, raw, actor] = await Promise.all([
    params,
    searchParams,
    getCurrentAuthorizationActor(),
  ]);
  const template = getTemplate(templateId);
  if (!template) notFound();
  const search = raw ?? {};
  redirectToSavedFilters(
    `/reports/dashboards/templates/${templateId}`,
    search,
    canonicalFilters(template.filters)
  );
  const filters = canonicalFilters(filterQuery(search));
  const context = await loadWorkspaceContext(actor, new URLSearchParams(filters).getAll('team'));
  const widgets = template.widgets
    .map((widget, index) =>
      normalizeWidget({
        id: `t${index}`,
        metricKey: widget.metricKey,
        title: widget.title ?? null,
        position: widget.position,
        config: widget.config,
      })
    )
    .flatMap(widget => {
      const entry = widget && getCatalogEntry(widget.metricKey);
      return widget && entry && canSeeAccess(actor, entry.access) ? [widget] : [];
    });
  return (
    <DashboardWorkspace
      dashboard={{
        id: null,
        templateId: template.id,
        name: template.name,
        description: template.description,
        visibility: 'PRIVATE',
        teamId: null,
        isDefault: false,
        revision: 0,
        ownerName: null,
        canEdit: false,
        refreshSeconds: 0,
        showMigrationNotice: false,
        savedFilters: canonicalFilters(template.filters),
        widgets,
      }}
      filters={filters}
      {...context}
      share={{ linksEnabled: false, links: [] }}
      schedules={[]}
      canSchedule={false}
    />
  );
}
