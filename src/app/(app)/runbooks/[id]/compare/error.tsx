'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function RunbookCompareError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView
      title="Version comparison couldn't load"
      logScope="RunbookCompare"
      backHref="/runbooks"
      backLabel="Back to runbooks"
      {...props}
    />
  );
}
