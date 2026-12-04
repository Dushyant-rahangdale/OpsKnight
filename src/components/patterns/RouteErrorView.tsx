'use client';

import { useEffect } from 'react';
import ErrorState from '@/components/patterns/ErrorState';
import { logger } from '@/lib/logger';
import { getUserFacingErrorMessage } from '@/lib/user-facing-error';

type RouteErrorViewProps = {
  title: string;
  logScope: string;
  error: Error & { digest?: string };
  reset: () => void;
  backHref?: string;
  backLabel?: string;
};

/** Shared route-level error boundary UI using canonical ErrorState tokens and logger reporting. */
export default function RouteErrorView({
  title,
  logScope,
  error,
  reset,
  backHref = '/',
  backLabel = 'Go to dashboard',
}: RouteErrorViewProps) {
  useEffect(() => {
    logger.error(`[${logScope}] Render error`, {
      message: error.message,
      name: error.name,
      digest: error.digest,
    });
  }, [logScope, error]);

  return (
    <ErrorState
      title={title}
      message={getUserFacingErrorMessage(error)}
      errorCode={error.digest}
      onRetry={reset}
      backHref={backHref}
      backLabel={backLabel}
    />
  );
}
