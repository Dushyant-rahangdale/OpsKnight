'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';

/**
 * Tracks the latest pending URL query string across concurrent `startTransition` navigations
 * so rapid debounced search and filter updates never overwrite in-flight params.
 */
export function usePendingQueryParams() {
  const searchParams = useSearchParams();
  const committedQuery = searchParams?.toString() ?? '';
  const pendingQueryRef = useRef(committedQuery);

  useEffect(() => {
    pendingQueryRef.current = committedQuery;
  }, [committedQuery]);

  const buildQuery = useCallback((mutate: (params: URLSearchParams) => void) => {
    const prevQuery = pendingQueryRef.current;
    const params = new URLSearchParams(prevQuery);
    mutate(params);
    const nextQuery = params.toString();
    pendingQueryRef.current = nextQuery;
    return { prevQuery, nextQuery };
  }, []);

  const resetPendingQuery = useCallback(() => {
    pendingQueryRef.current = '';
  }, []);

  return { searchParams, buildQuery, resetPendingQuery };
}
