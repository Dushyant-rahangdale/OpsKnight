'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function ChangesError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteErrorView title="Changes couldn't load" logScope="Changes" {...props} />;
}
