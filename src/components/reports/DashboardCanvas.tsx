'use client';

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { getCatalogEntry } from '@/lib/reports/catalog';
import {
  GRID_COLUMNS,
  MAX_ROWS,
  compactLayout,
  widgetTitle,
  type DashboardWidgetView,
  type GridPosition,
} from '@/lib/reports/dashboard-model';
import { cn } from '@/lib/utils';
import type { WidgetState } from './useWidgetData';
import WidgetCard, { DragGrip } from './WidgetCard';

export const ROW_PX = 80;
const GAP_PX = 16;

function useWide() {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 768px)');
    const update = () => setWide(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide;
}

type Gesture = {
  id: string;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  origin: GridPosition;
};

const minSize = (metricKey: string) => {
  const shape = getCatalogEntry(metricKey)?.shape;
  return shape === 'number' || shape === 'note' ? { w: 2, h: 1 } : { w: 3, h: 2 };
};

/**
 * The dashboard grid: 12 columns of 80px rows. In edit mode a widget moves by its grip and
 * resizes by its corner, snapping to the grid while the others reflow around it; the grip
 * also takes arrow keys (Shift+arrows resize) so the layout can be changed without a mouse.
 * Phones get one column in reading order.
 */
export default function DashboardCanvas({
  widgets,
  states,
  filters,
  editing,
  selectedId,
  onLayoutChange,
  onConfigure,
  onDuplicate,
  onRemove,
  onRetry,
}: {
  widgets: DashboardWidgetView[];
  states: Record<string, WidgetState>;
  filters: string;
  editing: boolean;
  selectedId?: string | null;
  onLayoutChange: (widgets: DashboardWidgetView[]) => void;
  onConfigure: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
}) {
  const wide = useWide();
  const grid = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<DashboardWidgetView[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const shown = preview ?? widgets;

  const cell = () => {
    const width = grid.current?.clientWidth ?? 1200;
    return {
      col: (width - GAP_PX * (GRID_COLUMNS - 1)) / GRID_COLUMNS + GAP_PX,
      row: ROW_PX + GAP_PX,
    };
  };

  const place = (id: string, position: GridPosition) => {
    const { w: minW, h: minH } = minSize(widgets.find(w => w.id === id)?.metricKey ?? '');
    const w = Math.min(GRID_COLUMNS, Math.max(minW, position.w));
    const h = Math.min(MAX_ROWS, Math.max(minH, position.h));
    const next = widgets.map(widget =>
      widget.id === id
        ? {
            ...widget,
            position: {
              w,
              h,
              x: Math.min(GRID_COLUMNS - w, Math.max(0, position.x)),
              y: Math.max(0, position.y),
            },
          }
        : widget
    );
    return compactLayout(next, id);
  };

  const begin = (event: ReactPointerEvent, widget: DashboardWidgetView, mode: Gesture['mode']) => {
    if (!editing || !wide || event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    setActiveId(widget.id);
    gesture.current = {
      id: widget.id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      origin: widget.position,
    };
  };

  const move = (event: ReactPointerEvent) => {
    const active = gesture.current;
    if (!active) return;
    const size = cell();
    const dx = Math.round((event.clientX - active.startX) / size.col);
    const dy = Math.round((event.clientY - active.startY) / size.row);
    const { origin } = active;
    setPreview(
      place(
        active.id,
        active.mode === 'move'
          ? { ...origin, x: origin.x + dx, y: origin.y + dy }
          : { ...origin, w: origin.w + dx, h: origin.h + dy }
      )
    );
  };

  const end = () => {
    if (!gesture.current) return;
    gesture.current = null;
    setActiveId(null);
    if (preview) onLayoutChange(preview);
    setPreview(null);
  };

  const keyboard = (event: React.KeyboardEvent, widget: DashboardWidgetView) => {
    const step: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    if (!Object.prototype.hasOwnProperty.call(step, event.key)) return;
    event.preventDefault();
    // eslint-disable-next-line security/detect-object-injection -- own-property checked above
    const [dx, dy] = step[event.key];
    const p = widget.position;
    const next = place(
      widget.id,
      event.shiftKey ? { ...p, w: p.w + dx, h: p.h + dy } : { ...p, x: p.x + dx, y: p.y + dy }
    );
    onLayoutChange(next);
    const moved = next.find(w => w.id === widget.id)!.position;
    setAnnouncement(
      `${widgetTitle(widget)}: column ${moved.x + 1}, row ${moved.y + 1}, ${moved.w} columns wide, ${moved.h} rows tall`
    );
  };

  if (!widgets.length) return null;

  const ordered = [...shown].sort(
    (a, b) => a.position.y - b.position.y || a.position.x - b.position.x
  );
  const rows = Math.max(...shown.map(w => w.position.y + w.position.h));

  return (
    <>
      <div
        ref={grid}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        className={wide ? 'grid' : 'flex flex-col gap-4'}
        style={
          wide
            ? ({
                gridTemplateColumns: `repeat(${GRID_COLUMNS}, minmax(0, 1fr))`,
                gridAutoRows: `${ROW_PX}px`,
                gap: `${GAP_PX}px`,
                minHeight: editing ? (rows + 2) * (ROW_PX + GAP_PX) : undefined,
                ...(editing
                  ? {
                      backgroundImage:
                        'linear-gradient(to right, hsl(var(--ui-border) / 0.45) 1px, transparent 1px)',
                      backgroundSize: `calc((100% + ${GAP_PX}px) / ${GRID_COLUMNS}) 100%`,
                    }
                  : {}),
              } as CSSProperties)
            : undefined
        }
      >
        {ordered.map(widget => {
          const { x, y, w, h } = widget.position;
          const dragging = preview !== null && activeId === widget.id;
          const isNote = getCatalogEntry(widget.metricKey)?.shape === 'note';
          return (
            <div
              key={widget.id}
              className={cn('min-w-0', dragging && 'z-20 opacity-90 [&>section]:shadow-lg')}
              style={
                wide
                  ? { gridColumn: `${x + 1} / span ${w}`, gridRow: `${y + 1} / span ${h}` }
                  : {
                      height: isNote
                        ? undefined
                        : Math.max(h, 2) * ROW_PX + (Math.max(h, 2) - 1) * GAP_PX,
                    }
              }
            >
              <WidgetCard
                widget={widget}
                state={states[widget.id]}
                filters={filters}
                editing={editing}
                selected={selectedId === widget.id}
                onRetry={() => onRetry(widget.id)}
                onConfigure={editing ? () => onConfigure(widget.id) : undefined}
                onDuplicate={() => onDuplicate(widget.id)}
                onRemove={() => onRemove(widget.id)}
                dragHandle={
                  editing && wide ? (
                    <DragGrip
                      aria-label={`Move ${widgetTitle(widget)}. Arrow keys move, Shift and arrow keys resize.`}
                      aria-roledescription="draggable widget"
                      onPointerDown={event => begin(event, widget, 'move')}
                      onKeyDown={event => keyboard(event, widget)}
                    />
                  ) : null
                }
                resizeHandle={
                  editing && wide ? (
                    <span
                      role="presentation"
                      onPointerDown={event => begin(event, widget, 'resize')}
                      className="absolute bottom-0 right-0 z-10 h-5 w-5 cursor-se-resize touch-none rounded-br-lg after:absolute after:bottom-1.5 after:right-1.5 after:h-2 after:w-2 after:border-b-2 after:border-r-2 after:border-muted-foreground/60 hover:after:border-foreground"
                    />
                  ) : null
                }
              />
            </div>
          );
        })}
      </div>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {editing && !wide && (
        <p className="text-center text-xs text-muted-foreground">
          Widgets stack in one column on small screens. Rearrange them on a wider screen.
        </p>
      )}
    </>
  );
}
