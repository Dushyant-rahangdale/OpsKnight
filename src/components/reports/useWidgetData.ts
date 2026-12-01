'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  mergeFilterQuery,
  type WidgetConfig,
  type WidgetResult,
} from '@/lib/reports/dashboard-model';

export type WidgetState =
  | { status: 'loading'; previous?: WidgetResult }
  | { status: 'ready'; result: WidgetResult }
  | { status: 'error'; message: string };

type Request = { id: string; metricKey: string; config: WidgetConfig };

/** Only the parts of a widget that change its data; title, size and text don't refetch. */
function dataKey(filters: string, widget: Request) {
  const {
    viz: _viz,
    text: _text,
    warnAt: _warn,
    badAt: _bad,
    target: _target,
    ...rest
  } = widget.config;
  return JSON.stringify([
    widget.metricKey,
    mergeFilterQuery(filters, rest.filters),
    rest.compare,
    rest.limit,
  ]);
}

const BATCH = 40;

/**
 * Widget values for the dashboard on screen. Widgets are fetched in one request per change;
 * moving, resizing or retitling a widget never refetches, and a refresh keeps the old numbers
 * visible until the new ones arrive.
 */
export function useWidgetData(filters: string, widgets: readonly Request[]) {
  const [states, setStates] = useState<Record<string, WidgetState>>({});
  const cache = useRef(new Map<string, WidgetResult>());
  const generation = useRef(0);

  const load = useCallback(
    async (requests: readonly Request[], force: boolean) => {
      const keyOf = new Map(requests.map(widget => [widget.id, dataKey(filters, widget)]));
      const missing = force
        ? requests
        : requests.filter(widget => !cache.current.has(keyOf.get(widget.id)!));

      setStates(current => {
        // Start from the current map: a partial refresh must not drop the other widgets.
        const next: Record<string, WidgetState> = { ...current };
        for (const widget of requests) {
          const cached = cache.current.get(keyOf.get(widget.id)!);
          const loading = missing.some(item => item.id === widget.id);
          const previous =
            current[widget.id]?.status === 'ready'
              ? (current[widget.id] as { result: WidgetResult }).result
              : cached;
          next[widget.id] = loading
            ? { status: 'loading', previous }
            : cached
              ? { status: 'ready', result: cached }
              : (current[widget.id] ?? { status: 'loading' });
        }
        return next;
      });
      if (!missing.length) return;

      const id = ++generation.current;
      for (let index = 0; index < missing.length; index += BATCH) {
        const batch = missing.slice(index, index + BATCH);
        try {
          const response = await fetch('/api/reports/widgets/data', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify({
              filters,
              widgets: batch.map(({ id: widgetId, metricKey, config }) => ({
                id: widgetId,
                metricKey,
                config,
              })),
            }),
          });
          const body = await response.json().catch(() => null);
          if (!response.ok || !body?.success) {
            throw new Error(
              response.status === 429
                ? 'Too many refreshes. Wait a moment and try again.'
                : body?.error || `The server returned HTTP ${response.status}.`
            );
          }
          const results = body.data.results as Record<string, WidgetResult>;
          if (id !== generation.current && !force) continue;
          for (const widget of batch) {
            const result = results[widget.id];
            if (result?.ok) cache.current.set(keyOf.get(widget.id)!, result);
          }
          setStates(current => {
            const next = { ...current };
            for (const widget of batch) {
              const result = results[widget.id];
              next[widget.id] = result
                ? { status: 'ready', result }
                : { status: 'error', message: 'No result was returned for this widget.' };
            }
            return next;
          });
        } catch (error) {
          const message =
            error instanceof TypeError
              ? 'Could not reach the server. Check your connection and try again.'
              : error instanceof Error
                ? error.message
                : 'Something went wrong.';
          setStates(current => {
            const next = { ...current };
            for (const widget of batch) next[widget.id] = { status: 'error', message };
            return next;
          });
        }
      }
    },
    [filters]
  );

  const signature = widgets.map(widget => `${widget.id}:${dataKey(filters, widget)}`).join('|');
  const latest = useRef(widgets);
  // Declared before the fetch effect, so that effect always sees the current widgets.
  useEffect(() => {
    latest.current = widgets;
  });

  useEffect(() => {
    const timer = setTimeout(() => void load(latest.current, false), 120);
    return () => clearTimeout(timer);
  }, [signature, load]);

  const refresh = useCallback(
    (ids?: readonly string[]) =>
      load(ids ? latest.current.filter(widget => ids.includes(widget.id)) : latest.current, true),
    [load]
  );

  return { states, refresh };
}
