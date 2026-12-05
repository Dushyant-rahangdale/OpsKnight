'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function RunbookHealthError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView
      title="Runbook health couldn't load"
      logScope="RunbookHealth"
      backHref="/runbooks"
      backLabel="Back to runbooks"
      {...props}
    />
  );
}
