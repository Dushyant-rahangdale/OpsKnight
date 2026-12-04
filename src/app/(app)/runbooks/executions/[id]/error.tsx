'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function RunbookExecutionDetailError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView
      title="Execution details couldn't load"
      logScope="RunbookExecutionDetail"
      backHref="/runbooks/executions"
      backLabel="Back to executions"
      {...props}
    />
  );
}
