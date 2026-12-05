'use client';
import { memo } from 'react';
import {
  Activity,
  ChevronsUpDown,
  Database,
  FlaskConical,
  History,
  Sliders,
  type LucideIcon,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { underlineTabItemClass, underlineTabListClass } from '@/components/ui/underline-tab-styles';
import { cn } from '@/lib/utils';
import type { Area } from '../presentation-types';
import { AREAS } from './constants';

const TAB_ICONS = new Map<Area, LucideIcon>([
  ['overview', Activity],
  ['context', Database],
  ['rules', Sliders],
  ['test', FlaskConical],
  ['activity', History],
]);

/** Full-page-width underline option bar on tablet/desktop with a compact mobile dropdown picker. */
export const SectionNav = memo(function SectionNav({
  area,
  onSelect,
  errorCount,
}: {
  area: Area;
  onSelect: (area: Area) => void;
  errorCount: number;
}) {
  const current = AREAS.find(item => item.id === area) ?? AREAS[0];
  const CurrentIcon = current ? TAB_ICONS.get(current.id) : undefined;

  return (
    <>
      <div className="md:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Automation section: ${current?.label ?? 'Overview'}`}
              className="flex h-11 w-full items-center gap-2 rounded-lg border border-border bg-card px-3 text-left text-sm font-medium text-foreground shadow-2xs transition-colors hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {CurrentIcon && (
                <CurrentIcon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1 truncate">{current?.label ?? 'Overview'}</span>
              {errorCount > 0 && (
                <span
                  aria-hidden="true"
                  className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-semibold text-destructive-foreground"
                >
                  {errorCount}
                </span>
              )}
              <ChevronsUpDown
                className="h-4 w-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-(--radix-dropdown-menu-trigger-width) max-w-[calc(100vw-2rem)]"
          >
            <DropdownMenuRadioGroup value={area} onValueChange={value => onSelect(value as Area)}>
              {AREAS.map(({ id, label }) => {
                const Icon = TAB_ICONS.get(id);
                return (
                  <DropdownMenuRadioItem key={id} value={id} className="min-h-11 gap-2">
                    {Icon && (
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    {id === 'rules' && errorCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-semibold text-destructive-foreground"
                      >
                        {errorCount}
                      </span>
                    )}
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <nav aria-label="Automation sections" className="hidden w-full md:block">
        <div className={cn(underlineTabListClass, 'w-full')}>
          {AREAS.map(({ id, label }, index) => {
            const selected = area === id;
            const Icon = TAB_ICONS.get(id);
            return (
              <button
                key={id}
                type="button"
                aria-current={selected ? 'true' : undefined}
                title={`${label} (press ${index + 1})`}
                onClick={() => onSelect(id)}
                className={underlineTabItemClass(selected)}
              >
                {Icon && (
                  <Icon
                    className={cn(
                      'h-4 w-4 shrink-0 transition-colors',
                      selected
                        ? 'text-primary'
                        : 'text-muted-foreground group-hover:text-foreground'
                    )}
                    aria-hidden="true"
                  />
                )}
                <span>{label}</span>
                {id === 'rules' && errorCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-destructive px-1.5 text-[10px] font-bold text-destructive-foreground"
                  >
                    {errorCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
});
