'use client';

import React, { type ReactNode } from 'react';
import {
  SectionPane,
  SectionTabWorkspace,
  type WorkspaceSectionGroup,
} from '@/components/settings/layout/SectionTabWorkspace';

interface Props {
  overviewTab?: ReactNode;
  automationTab?: ReactNode;
  appUrlTab: ReactNode;
  ssoTab: ReactNode;
  scimTab?: ReactNode;
  retentionTab: ReactNode;
  envTab: ReactNode;
  ssoEnabled: boolean;
  scimEnabled?: boolean;
  appUrlConfigured: boolean;
  allEnvOk: boolean;
  missingCount: number;
}

/**
 * Grouped left-rail section workspace for `/settings/system`, replacing the wide scrolling tab bar
 * with the same SectionTabWorkspace rail pattern used across Intelligence settings.
 */
export default function SystemSettingsTabs({
  overviewTab,
  automationTab,
  appUrlTab,
  ssoTab,
  scimTab,
  retentionTab,
  envTab,
  ssoEnabled,
  scimEnabled,
  appUrlConfigured,
  allEnvOk,
  missingCount,
}: Props) {
  const groups: WorkspaceSectionGroup[] = [
    ...(overviewTab
      ? [
          {
            label: 'System Overview',
            sections: [
              {
                id: 'overview',
                label: 'Overview',
                icon: 'activity' as const,
                badge: 'Live',
                badgeTone: 'positive' as const,
              },
            ],
          },
        ]
      : []),
    {
      label: 'Routing & Identity',
      sections: [
        {
          id: 'app-url',
          label: 'App URL',
          icon: 'globe' as const,
          badge: !appUrlConfigured ? 'Fallback' : undefined,
          badgeTone: !appUrlConfigured ? ('attention' as const) : undefined,
        },
        {
          id: 'sso',
          label: 'SSO & Auth',
          icon: 'shield' as const,
          badge: ssoEnabled ? 'Enabled' : undefined,
          badgeTone: ssoEnabled ? ('positive' as const) : undefined,
        },
        ...(scimTab
          ? [
              {
                id: 'scim',
                label: 'SCIM Provisioning',
                icon: 'user-check' as const,
                badge: scimEnabled ? 'Active' : 'SCIM 2.0',
                badgeTone: scimEnabled ? ('positive' as const) : ('neutral' as const),
              },
            ]
          : []),
      ],
    },
    {
      label: 'Operations & Data',
      sections: [
        ...(automationTab
          ? [
              {
                id: 'automation',
                label: 'Automation',
                icon: 'zap' as const,
              },
            ]
          : []),
        {
          id: 'retention',
          label: 'Data Retention',
          icon: 'database' as const,
        },
        {
          id: 'environment',
          label: 'Environment',
          icon: 'key' as const,
          badge: !allEnvOk ? `${missingCount} missing` : undefined,
          badgeTone: !allEnvOk ? ('attention' as const) : undefined,
        },
      ],
    },
  ];

  return (
    <SectionTabWorkspace
      groups={groups}
      navLabel="System sections"
      defaultSectionId={overviewTab ? 'overview' : 'app-url'}
      backHref="/settings"
      backLabel="All settings"
    >
      {overviewTab && <SectionPane ids={['overview']}>{overviewTab}</SectionPane>}
      <SectionPane ids={['app-url']}>{appUrlTab}</SectionPane>
      <SectionPane ids={['sso']}>{ssoTab}</SectionPane>
      {scimTab && <SectionPane ids={['scim']}>{scimTab}</SectionPane>}
      {automationTab && <SectionPane ids={['automation']}>{automationTab}</SectionPane>}
      <SectionPane ids={['retention']}>{retentionTab}</SectionPane>
      <SectionPane ids={['environment']}>{envTab}</SectionPane>
    </SectionTabWorkspace>
  );
}
