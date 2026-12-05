'use client';

import type { ReactNode } from 'react';
import { History, PlayCircle, Settings2, ShieldCheck } from 'lucide-react';
import DetailTabs, { type DetailTabItem } from '@/components/ui/DetailTabs';

type AutomationRuleTabsProps = {
  defaultTab?: string;
  readinessBlockedCount: number;
  readinessWarningCount: number;
  versionLabel?: string;
  executionsCount: number;
  runContent: ReactNode;
  readinessContent: ReactNode;
  configContent: ReactNode;
  historyContent: ReactNode;
};

/**
 * Full-width underline option bar (with mobile SectionPicker) matching the Service detail page.
 */
export function AutomationRuleTabs({
  defaultTab = 'run',
  readinessBlockedCount,
  readinessWarningCount,
  versionLabel,
  executionsCount,
  runContent,
  readinessContent,
  configContent,
  historyContent,
}: AutomationRuleTabsProps) {
  const readinessCount =
    readinessBlockedCount > 0
      ? readinessBlockedCount
      : readinessWarningCount > 0
        ? readinessWarningCount
        : undefined;
  const readinessTone =
    readinessBlockedCount > 0
      ? ('critical' as const)
      : readinessWarningCount > 0
        ? ('attention' as const)
        : ('neutral' as const);

  const tabs: DetailTabItem[] = [
    {
      id: 'run',
      label: 'Run & validate',
      icon: <PlayCircle />,
      content: runContent,
      keepMounted: true,
    },
    {
      id: 'readiness',
      label: 'Readiness & policy',
      icon: <ShieldCheck />,
      count: readinessCount,
      countTone: readinessTone,
      content: readinessContent,
    },
    {
      id: 'config',
      label: 'Configuration',
      icon: <Settings2 />,
      badge: versionLabel ? (
        <span className="rounded-full bg-muted-foreground/12 px-1.5 py-px font-mono text-xs font-medium leading-4 text-muted-foreground">
          {versionLabel}
        </span>
      ) : undefined,
      content: configContent,
    },
    {
      id: 'history',
      label: 'History & audit',
      icon: <History />,
      count: executionsCount > 0 ? executionsCount : undefined,
      content: historyContent,
    },
  ];

  const validTab = tabs.some(tab => tab.id === defaultTab) ? defaultTab : 'run';

  return (
    <DetailTabs
      tabs={tabs}
      defaultTab={validTab}
      syncWithUrl
      navigationMode="shallow"
      urlParamName="tab"
      layout="grid"
      label="Rule section"
    />
  );
}
