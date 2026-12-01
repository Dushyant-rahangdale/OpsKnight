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
 * visible until the new ones arrive. Each widget remembers the newest request made for it, and a
 * response is applied only if it answers that request, so a slow older response (other filters,
 * an earlier refresh) can never overwrite newer numbers.
 */
export function useWidgetData(filters: string, widgets: readonly Request[]) {
  const [states, setStates] = useState<Record<string, WidgetState>>({});
  const cache = useRef(new Map<string, WidgetResult>());
  /** Widget id → token of the newest request for it. */
  const latest = useRef(new Map<string, string>());
  const sequence = useRef(0);

  const load = useCallback(
    async (requests: readonly Request[], force: boolean) => {
      const keyOf = new Map(requests.map(widget => [widget.id, dataKey(filters, widget)]));
      const missing = force
        ? requests
        : requests.filter(widget => !cache.current.has(keyOf.get(widget.id)!));
      const token = `${++sequence.current}`;
      for (const widget of requests) {
        // A cached answer is current for this widget; anything in flight for it is now stale.
        latest.current.set(widget.id, missing.includes(widget) ? token : `cached:${token}`);
      }

      setStates(current => {
        // Start from the current map: a partial refresh must not drop the other widgets.
        const next: Record<string, WidgetState> = { ...current };
        for (const widget of requests) {
          const cached = cache.current.get(keyOf.get(widget.id)!);
          const previous =
            current[widget.id]?.status === 'ready'
              ? (current[widget.id] as { result: WidgetResult }).result
              : cached;
          next[widget.id] = missing.includes(widget)
            ? { status: 'loading', previous }
            : cached
              ? { status: 'ready', result: cached }
              : (current[widget.id] ?? { status: 'loading' });
        }
        return next;
      });
      if (!missing.length) return;

      const isCurrent = (id: string) => latest.current.get(id) === token;
      for (let index = 0; index < missing.length; index += BATCH) {
        const batch = missing.slice(index, index + BATCH);
        try {
          const response = await fetch('/api/reports/widgets/data', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify({
              filters,
              widgets: batch.map(({ id, metricKey, config }) => ({ id, metricKey, config })),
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
          // Cache every good answer under its own key, even if it is no longer on screen.
          for (const widget of batch) {
            const result = results[widget.id];
            if (result?.ok) cache.current.set(keyOf.get(widget.id)!, result);
          }
          setStates(current => {
            const next = { ...current };
            for (const widget of batch) {
              if (!isCurrent(widget.id)) continue;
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
            for (const widget of batch) {
              if (isCurrent(widget.id)) next[widget.id] = { status: 'error', message };
            }
            return next;
          });
        }
      }
    },
    [filters]
  );

  const signature = widgets.map(widget => `${widget.id}:${dataKey(filters, widget)}`).join('|');
  const current = useRef(widgets);
  // Declared before the fetch effect, so that effect always sees the current widgets.
  useEffect(() => {
    current.current = widgets;
  });

  useEffect(() => {
    const timer = setTimeout(() => void load(current.current, false), 120);
    return () => clearTimeout(timer);
  }, [signature, load]);

  const refresh = useCallback(
    (ids?: readonly string[]) =>
      load(ids ? current.current.filter(widget => ids.includes(widget.id)) : current.current, true),
    [load]
  );

  return { states, refresh };
}
