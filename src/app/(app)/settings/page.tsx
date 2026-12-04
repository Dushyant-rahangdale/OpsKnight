import Link from 'next/link';
import { getUserPermissions } from '@/lib/rbac';
import prisma from '@/lib/prisma';
import { SETTINGS_NAV_SECTIONS } from '@/components/settings/navConfig';
import { Globe, KeyRound, Puzzle, Settings, SlidersHorizontal } from 'lucide-react';
import { PageHeader } from '@/components/patterns';
import SettingsSearchTrigger from '@/components/settings/SettingsSearchTrigger';
import { SettingsDirectory } from '@/components/settings/SettingsDirectory';
import {
  loadIntegrationStates,
  type IntegrationStatus,
} from '@/components/settings/integrations/load-integration-states';
import { requirePageAccess } from '@/lib/access/server';
import { canAccessPath } from '@/lib/access/pages';

const notConnected: IntegrationStatus = { state: 'not_connected', label: 'Not connected' };
const unavailable: IntegrationStatus = { state: 'error', label: "Couldn't check" };

export default async function SettingsOverviewPage() {
  await requirePageAccess('/settings');
  const permissions = await getUserPermissions();

  const now = new Date();
  const apiKeysQuery =
    permissions.authenticated && permissions.id
      ? prisma.apiKey.count({
          where: {
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            ...(permissions.isAdmin ? {} : { userId: permissions.id }),
          },
        })
      : Promise.resolve(0);

  const [
    integrationsResult,
    apiKeysResult,
    notificationProvidersResult,
    statusPageResult,
    customFieldsResult,
  ] = await Promise.allSettled([
    permissions.isAdmin ? loadIntegrationStates() : Promise.resolve(null),
    apiKeysQuery,
    permissions.isAdmin
      ? prisma.notificationProvider.count({ where: { enabled: true } })
      : Promise.resolve(0),
    permissions.isAdmin
      ? prisma.statusPage.findFirst({
          select: { enabled: true, privacyMode: true },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        })
      : Promise.resolve(null),
    permissions.isAdmin ? prisma.customField.count() : Promise.resolve(0),
  ]);

  const integrations = integrationsResult.status === 'fulfilled' ? integrationsResult.value : null;
  const apiKeysFailed = apiKeysResult.status === 'rejected';
  const activeApiKeysCount = apiKeysResult.status === 'fulfilled' ? apiKeysResult.value : 0;
  const notifFailed = notificationProvidersResult.status === 'rejected';
  const notificationProvidersCount =
    notificationProvidersResult.status === 'fulfilled' ? notificationProvidersResult.value : 0;
  const statusPageFailed = statusPageResult.status === 'rejected';
  const statusPage = statusPageResult.status === 'fulfilled' ? statusPageResult.value : null;
  const customFieldsFailed = customFieldsResult.status === 'rejected';
  const customFieldsCount =
    customFieldsResult.status === 'fulfilled' ? customFieldsResult.value : 0;

  const integrationStatus = (status: IntegrationStatus | undefined) =>
    integrationsResult.status === 'rejected' ? unavailable : (status ?? notConnected);

  const itemStatuses = new Map<string, IntegrationStatus>(
    permissions.isAdmin
      ? [
          ['slack', integrationStatus(integrations?.slack)],
          ['microsoft-teams', integrationStatus(integrations?.['microsoft-teams'])],
          ['chatops', integrationStatus(integrations?.chatops)],
          ['jira', integrationStatus(integrations?.jira)],
          [
            'status-page',
            statusPageFailed
              ? unavailable
              : statusPage?.enabled
                ? {
                    state: 'connected',
                    label: statusPage.privacyMode === 'PUBLIC' ? 'Public' : 'Published',
                  }
                : { state: 'not_connected', label: 'Off' },
          ],
          [
            'notifications-admin',
            notifFailed
              ? unavailable
              : notificationProvidersCount > 0
                ? { state: 'connected', label: `${notificationProvidersCount} active` }
                : { state: 'not_connected', label: 'Defaults only' },
          ],
          [
            'custom-fields',
            customFieldsFailed
              ? unavailable
              : customFieldsCount > 0
                ? { state: 'connected', label: `${customFieldsCount} defined` }
                : { state: 'not_connected', label: 'None' },
          ],
          [
            'api-keys',
            apiKeysFailed
              ? unavailable
              : activeApiKeysCount > 0
                ? { state: 'connected', label: `${activeApiKeysCount} active` }
                : { state: 'not_connected', label: 'None active' },
          ],
        ]
      : []
  );

  const connectedIntegrations = integrations
    ? Object.values(integrations).filter(s => s.state === 'connected').length
    : 0;

  const canAccess = (item: { href: string }) => canAccessPath(item.href, permissions.capabilities);
  const directorySections = SETTINGS_NAV_SECTIONS.filter(section => section.id !== 'overview')
    .map(section => ({
      ...section,
      items: section.items.filter(canAccess),
    }))
    .filter(section => section.items.length > 0);
  const statusRecord = Object.fromEntries(itemStatuses.entries());
  const setupAttention = permissions.isAdmin
    ? [
        ...(integrations && connectedIntegrations === 0
          ? [{ label: 'Connect alert integrations', href: '/settings/integrations' }]
          : []),
        ...(!notifFailed && notificationProvidersCount === 0
          ? [{ label: 'Configure notification providers', href: '/settings/notifications' }]
          : []),
        ...(!statusPageFailed && !statusPage?.enabled
          ? [{ label: 'Enable public status page', href: '/settings/status-pages' }]
          : []),
        ...(!customFieldsFailed && customFieldsCount === 0
          ? [{ label: 'Add custom incident fields', href: '/settings/custom-fields' }]
          : []),
      ]
    : [];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Workspace Configuration"
        title="Settings"
        icon={Settings}
        description="Your account, workspace configuration, integrations and platform operations."
        primaryAction={<SettingsSearchTrigger tone="inverse" alwaysShowLabel />}
        stats={
          permissions.isAdmin
            ? [
                {
                  label: 'Integrations',
                  value:
                    integrationsResult.status === 'rejected'
                      ? '—'
                      : `${connectedIntegrations} connected`,
                  icon: <Puzzle className="h-3.5 w-3.5" aria-hidden="true" />,
                  href: '/settings/integrations',
                },
                {
                  label: 'API keys',
                  value: apiKeysFailed ? '—' : `${activeApiKeysCount} active`,
                  icon: <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />,
                  href: '/settings/api-keys',
                },
                {
                  label: 'Custom fields',
                  value: customFieldsFailed ? '—' : customFieldsCount,
                  icon: <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />,
                  href: '/settings/custom-fields',
                },
                {
                  label: 'Status page',
                  value: statusPageFailed ? '—' : statusPage?.enabled ? 'Published' : 'Off',
                  icon: <Globe className="h-3.5 w-3.5" aria-hidden="true" />,
                  href: '/settings/status-pages',
                },
              ]
            : undefined
        }
      />

      {setupAttention.length > 0 && (
        <div
          aria-label="Workspace setup recommendations"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-status-elevated" aria-hidden="true" />
            Needs setup
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {setupAttention.map(item => (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                className="rounded-md border border-border bg-muted/60 px-2 py-1 font-medium text-foreground transition-colors hover:bg-muted"
              >
                {item.label}
              </Link>
            ))}
          </div>
        </div>
      )}

      <SettingsDirectory
        sections={directorySections}
        itemStatuses={statusRecord}
        showAllIntegrationsLink={canAccessPath('/settings/integrations', permissions.capabilities)}
      />
    </div>
  );
}
