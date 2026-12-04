'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowUpRight,
  Globe,
  Info,
  LayoutTemplate,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  SearchX,
  Server,
  Trash2,
  UsersRound,
  Zap,
} from 'lucide-react';
import UserAvatar from '@/components/UserAvatar';
import {
  DirectoryCardGrid,
  DirectoryHeader,
  DirectoryPrimaryCell,
  DirectoryTable,
  EmptyState,
  FilterBar,
  FilterChip,
  FilterField,
  RelativeTime,
  SeverityBadge,
  TruncatedText,
  toneClasses,
  useDirectoryColumns,
  useDirectoryView,
  type DirectoryColumn,
} from '@/components/patterns';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/shadcn/sheet';
import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';
import CreateIncidentButton, {
  CreateIncidentMenuItem,
} from '@/components/incident/CreateIncidentButton';
import TemplateCreateForm from '@/components/incident/TemplateCreateForm';
import TemplateMarkdownPreview from '@/components/incident/TemplateMarkdownPreview';
import type { TemplateDefaultRolesValue } from '@/components/incident/TemplateDefaultRoles';
import { INCIDENT_ROLES, type IncidentRoleKey } from '@/lib/incidents/roles';
import { deleteTemplate, updateTemplate } from '@/app/(app)/incidents/template-actions';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';

export type IncidentTemplateItem = {
  id: string;
  revision?: number;
  name: string;
  description: string | null;
  title: string;
  descriptionText: string | null;
  defaultUrgency: 'HIGH' | 'MEDIUM' | 'LOW';
  defaultPriority: string | null;
  defaultServiceId: string | null;
  defaultRoles?: unknown;
  createdById: string | null;
  isPublic: boolean;
  createdAt: Date | string;
  updatedAt?: Date | string;
  createdBy?: {
    id: string;
    name: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  defaultService?: { id: string; name: string } | null;
};

type TemplatesListClientProps = {
  templates: IncidentTemplateItem[];
  services?: Array<{ id: string; name: string }>;
  users?: Array<{ id: string; name: string }>;
  currentUserId?: string;
  canManageTemplates: boolean;
  /** Admins may manage any template; others only their own. */
  isAdmin?: boolean;
};

type TemplateFilter = 'ALL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'PUBLIC' | 'PRIVATE';
type SortOption = 'newest' | 'name' | 'urgency';

function parseDefaultRoles(raw: unknown): TemplateDefaultRolesValue {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(
    INCIDENT_ROLES.flatMap(role => {
      const val = Reflect.get(raw, role.key);
      return typeof val === 'string' && val.trim() ? [[role.key as IncidentRoleKey, val]] : [];
    })
  ) as TemplateDefaultRolesValue;
}

function urgencyRank(urgency: IncidentTemplateItem['defaultUrgency']): number {
  switch (urgency) {
    case 'HIGH':
      return 3;
    case 'MEDIUM':
      return 2;
    case 'LOW':
      return 1;
  }
}

function VisibilityBadge({ isPublic }: { isPublic: boolean }) {
  return isPublic ? (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded-full border px-2 text-2xs font-medium',
        toneClasses('ok').soft
      )}
    >
      <Globe className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      Public
    </span>
  ) : (
    <span className="inline-flex h-5 items-center gap-1 rounded-full border border-border bg-muted px-2 text-2xs font-medium text-muted-foreground">
      <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      Private
    </span>
  );
}

export default function TemplatesListClient({
  templates,
  services = [],
  users = [],
  currentUserId,
  canManageTemplates,
  isAdmin = false,
}: TemplatesListClientProps) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<TemplateFilter>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [view, setView] = useDirectoryView('incident-templates', 'table');
  const [templateToDelete, setTemplateToDelete] = useState<{ id: string; name: string } | null>(
    null
  );
  const [inspected, setInspected] = useState<{
    template: IncidentTemplateItem;
    mode: 'view' | 'edit';
  } | null>(null);

  const canModifyTemplate = (tpl: IncidentTemplateItem) =>
    canManageTemplates && (tpl.createdById === currentUserId || isAdmin);

  const filteredTemplates = useMemo(() => {
    return templates
      .filter(tpl => {
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchName = tpl.name.toLowerCase().includes(q);
          const matchTitle = tpl.title.toLowerCase().includes(q);
          const matchDesc = tpl.description?.toLowerCase().includes(q) || false;
          const matchService = tpl.defaultService?.name.toLowerCase().includes(q) || false;
          const matchAuthor = tpl.createdBy?.name.toLowerCase().includes(q) || false;

          if (!matchName && !matchTitle && !matchDesc && !matchService && !matchAuthor) {
            return false;
          }
        }

        if (activeFilter === 'HIGH') return tpl.defaultUrgency === 'HIGH';
        if (activeFilter === 'MEDIUM') return tpl.defaultUrgency === 'MEDIUM';
        if (activeFilter === 'LOW') return tpl.defaultUrgency === 'LOW';
        if (activeFilter === 'PUBLIC') return tpl.isPublic;
        if (activeFilter === 'PRIVATE') return !tpl.isPublic;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'name') {
          return a.name.localeCompare(b.name);
        }
        if (sortBy === 'urgency') {
          return urgencyRank(b.defaultUrgency) - urgencyRank(a.defaultUrgency);
        }
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [templates, searchQuery, activeFilter, sortBy]);

  const counts = useMemo(
    () => ({
      all: templates.length,
      high: templates.filter(t => t.defaultUrgency === 'HIGH').length,
      medium: templates.filter(t => t.defaultUrgency === 'MEDIUM').length,
      low: templates.filter(t => t.defaultUrgency === 'LOW').length,
      public: templates.filter(t => t.isPublic).length,
      private: templates.filter(t => !t.isPublic).length,
    }),
    [templates]
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim() || activeFilter !== 'ALL' || sortBy !== 'newest'
  );

  const clearAllFilters = () => {
    setSearchQuery('');
    setActiveFilter('ALL');
    setSortBy('newest');
  };

  const handleConfirmDelete = async (): Promise<{ error?: string } | void> => {
    if (!templateToDelete) return;
    const { id, name } = templateToDelete;
    try {
      await deleteTemplate(id);
      notify.success(`Template "${name}" deleted`);
      if (inspected?.template.id === id) setInspected(null);
      setTemplateToDelete(null);
      router.refresh();
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Failed to delete template' };
    }
  };

  const columns: DirectoryColumn<IncidentTemplateItem>[] = useMemo(
    () => [
      {
        id: 'template',
        header: 'Template',
        className: 'w-[28%] max-w-0',
        cell: tpl => (
          <DirectoryPrimaryCell
            title={
              <button
                type="button"
                onClick={() => setInspected({ template: tpl, mode: 'view' })}
                className="min-w-0 max-w-full text-left font-medium text-foreground hover:underline focus-visible:rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <TruncatedText text={tpl.name} />
              </button>
            }
            subtitle={tpl.description ?? undefined}
          />
        ),
      },
      {
        id: 'defaultTitle',
        header: 'Default Incident Title',
        hideable: true,
        className: 'hidden w-[26%] max-w-0 lg:table-cell',
        cell: tpl => <TruncatedText text={tpl.title} className="text-xs text-foreground" />,
      },
      {
        id: 'severity',
        header: 'Severity',
        hideable: true,
        className: 'w-40',
        cell: tpl => (
          <div className="flex flex-wrap items-center gap-1.5">
            <SeverityBadge urgency={tpl.defaultUrgency} size="xs" />
            {tpl.defaultPriority && <SeverityBadge priority={tpl.defaultPriority} size="xs" />}
          </div>
        ),
      },
      {
        id: 'service',
        header: 'Service',
        hideable: true,
        className: 'hidden w-40 md:table-cell max-w-0',
        cell: tpl =>
          tpl.defaultService ? (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-foreground">
              <Server className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <TruncatedText text={tpl.defaultService.name} />
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        id: 'visibility',
        header: 'Visibility',
        hideable: true,
        className: 'w-28',
        cell: tpl => <VisibilityBadge isPublic={tpl.isPublic} />,
      },
      {
        id: 'author',
        header: 'Author',
        hideable: true,
        className: 'hidden w-44 xl:table-cell',
        cell: tpl => (
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            {tpl.createdBy ? (
              <>
                <UserAvatar
                  userId={tpl.createdBy.id}
                  avatarUrl={tpl.createdBy.avatarUrl}
                  name={tpl.createdBy.name}
                  gender={tpl.createdBy.gender}
                  size="xs"
                  aria-hidden
                />
                <TruncatedText text={tpl.createdBy.name} className="max-w-28 text-foreground" />
              </>
            ) : (
              <span>System</span>
            )}
            <span aria-hidden="true">·</span>
            <RelativeTime date={tpl.createdAt} className="shrink-0" />
          </div>
        ),
      },
    ],
    []
  );

  const columnVisibility = useDirectoryColumns('incident-templates', columns);

  const renderRowActions = (tpl: IncidentTemplateItem) => {
    const canModify = canModifyTemplate(tpl);
    return (
      <div className="inline-flex items-center gap-1.5">
        <CreateIncidentButton
          templateId={tpl.id}
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-xs"
        >
          Use Template
        </CreateIncidentButton>
        {canModify && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                aria-label={`More options for template ${tpl.name}`}
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <CreateIncidentMenuItem templateId={tpl.id}>
                <ArrowUpRight />
                Declare Incident
              </CreateIncidentMenuItem>
              <DropdownMenuItem onSelect={() => setInspected({ template: tpl, mode: 'view' })}>
                <Info />
                View Details
              </DropdownMenuItem>
              {services.length > 0 && (
                <DropdownMenuItem onSelect={() => setInspected({ template: tpl, mode: 'edit' })}>
                  <Pencil />
                  Edit Template
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setTemplateToDelete({ id: tpl.id, name: tpl.name })}
              >
                <Trash2 />
                Delete Template
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    );
  };

  const renderMobileRow = (tpl: IncidentTemplateItem) => (
    <div className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setInspected({ template: tpl, mode: 'view' })}
          className="min-w-0 text-left text-sm font-medium text-foreground hover:underline cursor-pointer"
        >
          <TruncatedText text={tpl.name} />
        </button>
        <VisibilityBadge isPublic={tpl.isPublic} />
      </div>
      <TruncatedText text={tpl.title} className="text-xs text-muted-foreground" />
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <SeverityBadge urgency={tpl.defaultUrgency} size="xs" />
        {tpl.defaultPriority && <SeverityBadge priority={tpl.defaultPriority} size="xs" />}
        {tpl.defaultService && (
          <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
            <Server className="h-3 w-3" aria-hidden="true" />
            {tpl.defaultService.name}
          </span>
        )}
      </div>
    </div>
  );

  const inspectedRoles = useMemo(
    () => (inspected ? parseDefaultRoles(inspected.template.defaultRoles) : {}),
    [inspected]
  );

  const userNamesById = useMemo(() => new Map(users.map(u => [u.id, u.name])), [users]);

  if (templates.length === 0) {
    return (
      <EmptyState
        variant="simple"
        icon={<LayoutTemplate />}
        title="No incident templates yet"
        description="Create reusable templates with pre-filled titles, severities, affected services, and default roles."
        action={
          canManageTemplates ? (
            <Button asChild size="sm">
              <Link href="/incidents/templates/create">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Create First Template
              </Link>
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-3">
      <FilterBar
        search={{
          value: searchQuery,
          onChange: setSearchQuery,
          placeholder: 'Search templates by name, service, or title...',
          label: 'Search templates',
        }}
        chips={
          <>
            <FilterChip
              active={activeFilter === 'ALL'}
              count={counts.all}
              onClick={() => setActiveFilter('ALL')}
            >
              All
            </FilterChip>
            <FilterChip
              tone="critical"
              icon={<Zap />}
              active={activeFilter === 'HIGH'}
              count={counts.high}
              onClick={() => setActiveFilter(activeFilter === 'HIGH' ? 'ALL' : 'HIGH')}
            >
              High Urgency
            </FilterChip>
            <FilterChip
              tone="elevated"
              icon={<AlertCircle />}
              active={activeFilter === 'MEDIUM'}
              count={counts.medium}
              onClick={() => setActiveFilter(activeFilter === 'MEDIUM' ? 'ALL' : 'MEDIUM')}
            >
              Medium
            </FilterChip>
            <FilterChip
              tone="ok"
              icon={<Info />}
              active={activeFilter === 'LOW'}
              count={counts.low}
              onClick={() => setActiveFilter(activeFilter === 'LOW' ? 'ALL' : 'LOW')}
            >
              Low
            </FilterChip>
            <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-border sm:block" />
            <FilterChip
              tone="info"
              icon={<Globe />}
              active={activeFilter === 'PUBLIC'}
              count={counts.public}
              onClick={() => setActiveFilter(activeFilter === 'PUBLIC' ? 'ALL' : 'PUBLIC')}
            >
              Public
            </FilterChip>
            <FilterChip
              icon={<Lock />}
              active={activeFilter === 'PRIVATE'}
              count={counts.private}
              onClick={() => setActiveFilter(activeFilter === 'PRIVATE' ? 'ALL' : 'PRIVATE')}
            >
              Private
            </FilterChip>
          </>
        }
        filters={
          <FilterField label="Sort templates" htmlFor="templates-sort">
            <Select value={sortBy} onValueChange={val => setSortBy(val as SortOption)}>
              <SelectTrigger
                id="templates-sort"
                aria-label="Sort templates"
                className="h-9 w-44 text-sm"
              >
                <SelectValue placeholder="Sort templates" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest First</SelectItem>
                <SelectItem value="name">Name (A-Z)</SelectItem>
                <SelectItem value="urgency">Urgency (High to Low)</SelectItem>
              </SelectContent>
            </Select>
          </FilterField>
        }
        hasActiveFilters={hasActiveFilters}
        onClearAll={clearAllFilters}
      />

      <div className="overflow-hidden rounded-lg border border-border bg-card shadow-xs">
        <DirectoryHeader
          title="Templates directory"
          summary={`Showing ${filteredTemplates.length} of ${templates.length}`}
          columns={columnVisibility}
          density
          view={{ value: view, onChange: setView }}
        />

        {filteredTemplates.length === 0 ? (
          <EmptyState
            variant="simple"
            className="py-10"
            icon={<SearchX />}
            title="No matching templates"
            description={
              searchQuery.trim()
                ? `No templates matched "${searchQuery}". Try another keyword or clear filters.`
                : 'No templates match the selected filters.'
            }
            action={
              <Button variant="outline" size="sm" onClick={clearAllFilters}>
                Clear all filters
              </Button>
            }
          />
        ) : view === 'table' ? (
          <DirectoryTable
            rows={filteredTemplates}
            getRowId={tpl => tpl.id}
            columns={columns}
            hiddenColumns={columnVisibility.hidden}
            label="Incident templates"
            rowActions={renderRowActions}
            mobileRow={renderMobileRow}
            onInspect={tpl => setInspected({ template: tpl, mode: 'view' })}
            inspectLabel={tpl => `Inspect template ${tpl.name}`}
          />
        ) : (
          <DirectoryCardGrid>
            {filteredTemplates.map(tpl => (
              <div
                key={tpl.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/25"
              >
                <div className="space-y-2.5 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setInspected({ template: tpl, mode: 'view' })}
                      className="min-w-0 text-left text-sm font-semibold text-foreground hover:underline cursor-pointer"
                    >
                      <TruncatedText text={tpl.name} lines={1} />
                    </button>
                    <VisibilityBadge isPublic={tpl.isPublic} />
                  </div>

                  {tpl.description && (
                    <TruncatedText
                      as="p"
                      lines={2}
                      text={tpl.description}
                      className="text-xs text-muted-foreground"
                    />
                  )}

                  <div className="rounded-md border border-border/70 bg-muted/30 px-2.5 py-2 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SeverityBadge urgency={tpl.defaultUrgency} size="xs" />
                      {tpl.defaultPriority && (
                        <SeverityBadge priority={tpl.defaultPriority} size="xs" />
                      )}
                    </div>
                    <TruncatedText
                      text={tpl.title}
                      className="text-xs font-medium text-foreground"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
                  <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                    {tpl.defaultService && (
                      <span className="flex min-w-0 items-center gap-1 font-medium text-foreground">
                        <Server
                          className="h-3 w-3 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <TruncatedText text={tpl.defaultService.name} className="max-w-28" />
                      </span>
                    )}
                    {tpl.createdBy && (
                      <span className="flex min-w-0 items-center gap-1">
                        <UserAvatar
                          userId={tpl.createdBy.id}
                          avatarUrl={tpl.createdBy.avatarUrl}
                          name={tpl.createdBy.name}
                          gender={tpl.createdBy.gender}
                          size="xs"
                          aria-hidden
                        />
                        <TruncatedText text={tpl.createdBy.name} className="max-w-24" />
                      </span>
                    )}
                  </div>
                  {renderRowActions(tpl)}
                </div>
              </div>
            ))}
          </DirectoryCardGrid>
        )}
      </div>

      {/* Inspect / Edit Template Sheet */}
      <Sheet
        open={inspected !== null}
        onOpenChange={open => {
          if (!open) setInspected(null);
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          {inspected && (
            <>
              <SheetHeader className="border-b border-border pb-4">
                <div className="flex flex-wrap items-center gap-1.5">
                  <SeverityBadge urgency={inspected.template.defaultUrgency} size="xs" />
                  {inspected.template.defaultPriority && (
                    <SeverityBadge priority={inspected.template.defaultPriority} size="xs" />
                  )}
                  <VisibilityBadge isPublic={inspected.template.isPublic} />
                </div>
                <SheetTitle className="mt-1 text-base">{inspected.template.name}</SheetTitle>
                <SheetDescription>
                  {inspected.template.description ||
                    'Reusable defaults applied when creating an incident.'}
                </SheetDescription>
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <CreateIncidentButton templateId={inspected.template.id} size="sm">
                    Use Template
                  </CreateIncidentButton>
                  {canModifyTemplate(inspected.template) &&
                    services.length > 0 &&
                    inspected.mode === 'view' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setInspected({ template: inspected.template, mode: 'edit' })}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </Button>
                    )}
                  {inspected.mode === 'edit' && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setInspected({ template: inspected.template, mode: 'view' })}
                    >
                      Back to details
                    </Button>
                  )}
                </div>
              </SheetHeader>

              {inspected.mode === 'edit' ? (
                <div className="py-5">
                  <TemplateCreateForm
                    key={`${inspected.template.id}-${inspected.template.revision ?? 1}`}
                    mode="edit"
                    hidePreview
                    services={services}
                    users={users}
                    initialValues={{
                      name: inspected.template.name,
                      description: inspected.template.description ?? '',
                      title: inspected.template.title,
                      descriptionText: inspected.template.descriptionText ?? '',
                      defaultUrgency: inspected.template.defaultUrgency,
                      defaultPriority: inspected.template.defaultPriority ?? '',
                      defaultServiceId: inspected.template.defaultServiceId ?? '',
                      isPublic: inspected.template.isPublic,
                      defaultRoles: inspectedRoles,
                    }}
                    onCancel={() => setInspected({ template: inspected.template, mode: 'view' })}
                    action={async (_prevState, formData) => {
                      const result = await updateTemplate(
                        inspected.template.id,
                        inspected.template.revision ?? 1,
                        formData
                      );
                      if (!result.ok) {
                        notify.error(result.error);
                        return null;
                      }
                      notify.success('Template updated');
                      setInspected(null);
                      router.refresh();
                      return null;
                    }}
                  />
                </div>
              ) : (
                <div className="space-y-5 py-5 text-sm">
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">Default Title</p>
                    <p className="rounded-md border border-border bg-muted/30 px-3 py-2 font-medium text-foreground">
                      {inspected.template.title}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-muted-foreground">Affected Service</p>
                      <p className="text-xs font-medium text-foreground">
                        {inspected.template.defaultService?.name ?? 'Selected during triage'}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-muted-foreground">Created By</p>
                      <p className="text-xs text-foreground">
                        {inspected.template.createdBy?.name ?? 'System'}{' '}
                        <span className="text-muted-foreground">
                          (<RelativeTime date={inspected.template.createdAt} />)
                        </span>
                      </p>
                    </div>
                  </div>

                  {Object.keys(inspectedRoles).length > 0 && (
                    <div className="space-y-2">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <UsersRound className="h-3.5 w-3.5" aria-hidden="true" />
                        Default Incident Roles
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {INCIDENT_ROLES.map(role => {
                          const holderId = Object.entries(inspectedRoles).find(
                            ([roleKey]) => roleKey === role.key
                          )?.[1];
                          if (!holderId) return null;
                          return (
                            <div
                              key={role.key}
                              className="rounded-md border border-border bg-muted/20 px-3 py-2"
                            >
                              <p className="text-2xs font-medium text-muted-foreground">
                                {role.label}
                              </p>
                              <p className="mt-0.5 text-xs font-semibold text-foreground">
                                {userNamesById.get(holderId) ?? 'Assigned responder'}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">
                      Default Description &amp; Checklist
                    </p>
                    <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                      <TemplateMarkdownPreview
                        content={inspected.template.descriptionText ?? ''}
                        emptyTitle="No default description"
                        emptyHint="Responders fill in incident context manually when using this template."
                      />
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>

      <DeleteConfirmDialog
        open={Boolean(templateToDelete)}
        onOpenChange={open => {
          if (!open) setTemplateToDelete(null);
        }}
        title="Delete Incident Template"
        description={
          <>
            Delete template <strong>&quot;{templateToDelete?.name}&quot;</strong>? Existing
            incidents are not affected, but responders will no longer see it when creating new
            incidents.
          </>
        }
        confirmText="Delete Template"
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
