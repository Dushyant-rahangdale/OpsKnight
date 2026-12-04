'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function StatusDashboardError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView title="Status dashboard couldn't load" logScope="StatusDashboard" {...props} />
  );
}
