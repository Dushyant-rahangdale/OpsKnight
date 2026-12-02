import type { DashboardWidgetView, WidgetResult } from '@/lib/reports/dashboard-model';
import { dashboardCsv } from '@/lib/reports/summary';
import type { WidgetState } from './useWidgetData';

/** Downloads the numbers already on screen; nothing is re-queried. */
export function downloadDashboardCsv(
  name: string,
  widgets: readonly DashboardWidgetView[],
  states: Record<string, WidgetState>,
  filters: string
) {
  const results: Record<string, WidgetResult | undefined> = {};
  for (const widget of widgets) {
    const state = states[widget.id];
    results[widget.id] = state?.status === 'ready' ? state.result : undefined;
  }
  const csv = dashboardCsv(name, widgets, results, filters);
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'dashboard'}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
