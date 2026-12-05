'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function AlertsError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteErrorView title="Alerts couldn't load" logScope="Alerts" {...props} />;
}
