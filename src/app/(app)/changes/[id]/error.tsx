'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function ChangeDetailError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView
      title="Change details couldn't load"
      logScope="ChangeDetail"
      backHref="/changes"
      backLabel="Back to changes"
      {...props}
    />
  );
}
