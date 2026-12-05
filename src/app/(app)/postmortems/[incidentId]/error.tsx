'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function PostmortemDetailError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView
      title="Postmortem couldn't load"
      logScope="PostmortemDetail"
      backHref="/postmortems"
      backLabel="Back to postmortems"
      {...props}
    />
  );
}
