import type { ComponentType, ReactNode } from 'react';
import type { NavigationSummary } from '@/lib/runbooks/presentation/contracts';
import type { DetailStatItem } from '@/components/ui/DetailHeroBanner';
import PageHeader from '@/components/patterns/PageHeader';
import { RunbookModuleNav } from '@/components/runbooks/RunbookModuleNav';
import { FleetSubNav } from './FleetSubNav';
import { Activity, Server, ShieldCheck } from 'lucide-react';

export function FleetPageShell({
  title,
  description,
  section: _section,
  icon: Icon,
  actions,
  navigation,
  canManageSecrets,
  stats,
  children,
}: {
  title: string;
  description: ReactNode;
  section?: string;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  actions?: ReactNode;
  navigation: NavigationSummary;
  canManageSecrets: boolean;
  stats?: DetailStatItem[];
  children: ReactNode;
}) {
  const defaultStats: DetailStatItem[] = [
    {
      label: 'Online Agents',
      value: navigation.onlineAgents ?? 0,
      icon: <Server className="h-3.5 w-3.5 text-emerald-200" />,
      valueClassName:
        navigation.onlineAgents && navigation.onlineAgents > 0
          ? 'text-emerald-200 font-bold'
          : undefined,
      href: '/runbooks/agents?status=ONLINE',
    },
    {
      label: 'Active Executions',
      value: navigation.activeExecutions ?? 0,
      icon: <Activity className="h-3.5 w-3.5 text-sky-200" />,
      valueClassName:
        navigation.activeExecutions && navigation.activeExecutions > 0
          ? 'text-sky-200 font-bold'
          : undefined,
      href: '/runbooks/executions',
    },
    {
      label: 'Fleet Health',
      value: navigation.health,
      icon: <ShieldCheck className="h-3.5 w-3.5 text-emerald-200" />,
      valueClassName:
        navigation.health === 'HEALTHY'
          ? 'text-emerald-200 font-bold'
          : navigation.health === 'DEGRADED'
            ? 'text-amber-200 font-bold'
            : undefined,
      href: '/runbooks/health',
    },
  ];

  return (
    <div className="w-full space-y-4">
      <PageHeader
        eyebrow="Execution Infrastructure"
        title={title}
        icon={Icon ?? Server}
        description={description}
        primaryAction={actions}
        statsPlacement="bottom"
        stats={stats || defaultStats}
      />
      <RunbookModuleNav summary={navigation} />
      <div className="space-y-4 md:space-y-5">
        <FleetSubNav canManageSecrets={canManageSecrets} />
        {children}
      </div>
    </div>
  );
}
