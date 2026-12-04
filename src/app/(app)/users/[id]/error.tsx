'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function UserProfileError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView
      title="User profile couldn't load"
      logScope="UserProfile"
      backHref="/users"
      backLabel="Back to users"
      {...props}
    />
  );
}
