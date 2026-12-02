import { getCatalogEntry } from '@/lib/reports/catalog';
import type { GridPosition } from '@/lib/reports/dashboard-model';
import { cn } from '@/lib/utils';

/** The layout at a glance: each widget as a block, shaded by what it shows. */
export default function LayoutThumbnail({
  widgets,
}: {
  widgets: Array<{ metricKey: string; position: GridPosition }>;
}) {
  const rows = Math.max(1, ...widgets.map(widget => widget.position.y + widget.position.h));
  return (
    <div
      aria-hidden
      className="grid h-28 gap-1 overflow-hidden rounded-md bg-muted/60 p-2"
      style={{
        gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
        gridTemplateRows: `repeat(${Math.min(rows, 14)}, minmax(0, 1fr))`,
      }}
    >
      {widgets
        .filter(widget => widget.position.y < 14)
        .map((widget, index) => {
          const shape = getCatalogEntry(widget.metricKey)?.shape;
          return (
            <span
              key={index}
              className={cn(
                'rounded-[3px]',
                shape === 'number'
                  ? 'bg-[var(--chart-ordinal-1)] opacity-80'
                  : shape === 'note'
                    ? 'bg-transparent'
                    : 'bg-[var(--chart-ordinal-2)] opacity-60'
              )}
              style={{
                gridColumn: `${widget.position.x + 1} / span ${widget.position.w}`,
                gridRow: `${widget.position.y + 1} / span ${Math.min(widget.position.h, 14 - widget.position.y)}`,
              }}
            />
          );
        })}
    </div>
  );
}
