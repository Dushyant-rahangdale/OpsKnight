'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function AlertDetailError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView
      title="Alert details couldn't load"
      logScope="AlertDetail"
      backHref="/alerts"
      backLabel="Back to alerts"
      {...props}
    />
  );
}
