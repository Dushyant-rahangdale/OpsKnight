'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { DashboardWidgetView, WidgetResult } from '@/lib/reports/dashboard-model';
import { ROW_PX } from './DashboardCanvas';
import WidgetCard from './WidgetCard';

/** Read-only wallboard for a share link; refreshes every five minutes. */
export default function SharedDashboardView({
  name,
  description,
  widgets,
  results,
  hidden,
}: {
  name: string;
  description: string | null;
  widgets: DashboardWidgetView[];
  results: Record<string, WidgetResult>;
  hidden: number;
}) {
  const router = useRouter();
  const [now, setNow] = useState<string>('');
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser-only state after mount (hydration-safe)
    setNow(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    const timer = setInterval(() => router.refresh(), 5 * 60_000);
    return () => clearInterval(timer);
  }, [router, results]);
  return (
    <main className="mx-auto min-h-screen w-full max-w-[1600px] space-y-4 bg-background px-4 py-5 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">{name}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        <p className="text-xs text-muted-foreground">
          Read-only view · updated {now} · refreshes every 5 minutes
          {hidden > 0 ? ` · ${hidden} private widget${hidden === 1 ? '' : 's'} hidden` : ''}
        </p>
      </header>
      <div
        className="flex flex-col gap-4 md:grid"
        style={{ gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gridAutoRows: `${ROW_PX}px` }}
      >
        {widgets.map(widget => (
          <div
            key={widget.id}
            className="min-h-40 min-w-0 md:min-h-0"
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
              filters=""
              editing={false}
              publicView
              onRetry={() => router.refresh()}
            />
          </div>
        ))}
      </div>
    </main>
  );
}
