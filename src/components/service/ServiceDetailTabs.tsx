'use client';

import React, { type ReactNode } from 'react';
import DetailTabs, { DetailTabContent } from '@/components/ui/DetailTabs';
import { BookOpen, Flame, Settings, Sparkles, Workflow, Wrench } from 'lucide-react';

export type ServiceDetailTab =
  'automation' | 'incidents' | 'runbooks' | 'intelligence' | 'maintenance' | 'settings';

export type ServiceDetailTabsProps = {
  defaultTab?: string;
  activeIncidentCount: number;
  runbooksCount?: number;
  incidentsContent: ReactNode;
  automationContent?: ReactNode;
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
  defaultTab = 'incidents',
  activeIncidentCount,
  runbooksCount,
  incidentsContent,
  automationContent,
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
    {
      id: 'incidents',
      label: 'Incidents',
      icon: <Flame className="h-4 w-4" />,
      count: activeIncidentCount > 0 ? `${activeIncidentCount} Active` : '0',
    },
    {
      id: 'runbooks',
      label: 'Runbooks',
      icon: <BookOpen className="h-4 w-4" />,
      count: runbooksCount,
    },
    ...(automationContent
      ? [{ id: 'automation', label: 'Automation · Beta', icon: <Workflow className="h-4 w-4" /> }]
      : []),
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
      count: settingsBadge,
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
      <DetailTabContent value="incidents" className="mt-0 space-y-6">
        {incidentsContent}
      </DetailTabContent>
      <DetailTabContent value="automation" className="mt-0 space-y-6">
        {automationContent}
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
