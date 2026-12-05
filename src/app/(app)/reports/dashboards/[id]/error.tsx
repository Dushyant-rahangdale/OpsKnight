'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function DashboardWorkspaceError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView
      title="Dashboard couldn't load"
      logScope="DashboardWorkspace"
      backHref="/reports/dashboards"
      backLabel="Back to dashboards"
      {...props}
    />
  );
}
