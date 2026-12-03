'use client';

import React, { type ReactNode } from 'react';
import DetailTabs, { DetailTabContent } from '@/components/ui/DetailTabs';
import { BookOpen, Flame, LayoutDashboard, Settings, Sparkles, Wrench } from 'lucide-react';

export type ServiceDetailTab =
  'overview' | 'incidents' | 'runbooks' | 'intelligence' | 'maintenance' | 'settings';

export type ServiceDetailTabsProps = {
  defaultTab?: string;
  activeIncidentCount: number;
  runbooksCount?: number;
  /** Rendered only while Overview is the tab being viewed. */
  overviewContent: ReactNode;
  incidentsContent: ReactNode;
  /** Runbooks and automation rules, with the page's own switch between them. */
  runbooksContent: ReactNode;
  maintenanceContent: ReactNode;
  maintenanceActive?: boolean;
  /** Escalation, response policy, notifications, integrations and the rest live here, one section at a time. */
  settingsContent: ReactNode;
  /** Shown on the Settings tab, e.g. how many setup steps are still open. */
  settingsBadge?: number | string;
  /** Offers the Intelligence tab. The page passes its content only while the tab is selected. */
  showIntelligenceTab?: boolean;
  intelligenceContent?: ReactNode;
  actions?: ReactNode;
};

/** Operate the service from the tabs; everything that configures it sits behind Settings. */
export default function ServiceDetailTabs({
  defaultTab = 'overview',
  activeIncidentCount,
  runbooksCount,
  overviewContent,
  incidentsContent,
  runbooksContent,
  maintenanceContent,
  maintenanceActive,
  settingsContent,
  settingsBadge,
  showIntelligenceTab = false,
  intelligenceContent,
  actions,
}: ServiceDetailTabsProps) {
  const tabItems = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    {
      id: 'incidents',
      label: 'Incidents',
      icon: <Flame className="h-4 w-4" />,
      count: activeIncidentCount > 0 ? `${activeIncidentCount} active` : undefined,
      countTone: 'critical' as const,
    },
    {
      id: 'runbooks',
      label: 'Runbooks & automation',
      icon: <BookOpen className="h-4 w-4" />,
      count: runbooksCount,
    },
    ...(showIntelligenceTab
      ? [{ id: 'intelligence', label: 'Intelligence', icon: <Sparkles className="h-4 w-4" /> }]
      : []),
    {
      id: 'maintenance',
      label: 'Maintenance',
      icon: <Wrench className="h-4 w-4" />,
      count: maintenanceActive ? 'Active' : undefined,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: <Settings className="h-4 w-4" />,
      count: typeof settingsBadge === 'number' ? `${settingsBadge} to set up` : settingsBadge,
      countTone: 'attention' as const,
    },
  ];

  return (
    <DetailTabs
      layout="auto"
      tabs={tabItems}
      defaultTab={defaultTab}
      activeTab={defaultTab}
      navigationMode="server"
      actions={actions}
      className="space-y-6"
    >
      <DetailTabContent value="overview" className="mt-0">
        {overviewContent}
      </DetailTabContent>
      <DetailTabContent value="incidents" className="mt-0 space-y-6">
        {incidentsContent}
      </DetailTabContent>
      <DetailTabContent value="runbooks" className="mt-0 space-y-6">
        {runbooksContent}
      </DetailTabContent>
      {showIntelligenceTab && (
        <DetailTabContent value="intelligence" className="mt-0 space-y-6">
          {intelligenceContent}
        </DetailTabContent>
      )}
      <DetailTabContent value="maintenance" className="mt-0 space-y-6">
        {maintenanceContent}
      </DetailTabContent>
      <DetailTabContent value="settings" className="mt-0 space-y-6">
        {settingsContent}
      </DetailTabContent>
    </DetailTabs>
  );
}
