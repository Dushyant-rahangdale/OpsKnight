'use client';

import { useEffect } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import type { DashboardWidgetView, WidgetResult } from '@/lib/reports/dashboard-model';
import { ROW_PX } from './DashboardCanvas';
import WidgetCard from './WidgetCard';

/**
 * A print layout: the dashboard grid on a white page, no app chrome, opened in its own tab.
 * The browser's print dialog saves it as PDF.
 */
export default function PrintView({
  name,
  subtitle,
  widgets,
  results,
  filters,
}: {
  name: string;
  subtitle: string;
  widgets: DashboardWidgetView[];
  results: Record<string, WidgetResult>;
  filters: string;
}) {
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Wait for web fonts before triggering print so cards lay out cleanly; bail if unmounted early.
    const schedule = () => {
      if (cancelled) return;
      timer = setTimeout(() => {
        if (!cancelled) window.print();
      }, 350);
    };
    const fontsReady = document.fonts?.ready;
    if (fontsReady && typeof fontsReady.then === 'function') {
      void fontsReady.then(schedule, schedule);
    } else {
      schedule();
    }
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);
  return (
    <div className="mx-auto max-w-[1100px] space-y-4 bg-background p-6 print:p-0">
      <style>
        {
          '@page { size: A4 landscape; margin: 12mm; } @media print { [data-print-hide] { display: none !important; } section { break-inside: avoid; } }'
        }
      </style>
      <header className="print-include flex items-start justify-between gap-4 border-b pb-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">{name}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <Button data-print-hide variant="outline" onClick={() => window.print()}>
          <Printer className="h-4 w-4" aria-hidden /> Print or save as PDF
        </Button>
      </header>
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gridAutoRows: `${ROW_PX}px` }}
      >
        {widgets.map(widget => (
          <div
            key={widget.id}
            className="min-w-0"
            style={{
              gridColumn: `${widget.position.x + 1} / span ${widget.position.w}`,
              gridRow: `${widget.position.y + 1} / span ${widget.position.h}`,
            }}
          >
            <WidgetCard
              widget={widget}
              state={
                results[widget.id] ? { status: 'ready', result: results[widget.id] } : undefined
              }
              filters={filters}
              editing={false}
              onRetry={() => window.location.reload()}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
