import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export function RuleSection({
  id,
  icon: Icon,
  title,
  description,
  actions,
  children,
  className,
}: {
  id: string;
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const headingId = `${id}-heading`;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={cn(
        'scroll-mt-20 overflow-hidden rounded-xl border border-border/90 bg-card text-card-foreground shadow-2xs',
        className
      )}
    >
      <header className="flex flex-col justify-between gap-3 border-b border-border/80 bg-muted/25 px-4 py-4 sm:flex-row sm:items-start sm:gap-4 md:px-6 dark:bg-muted/15">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-background/90 text-muted-foreground shadow-2xs">
            <Icon className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0 space-y-0.5">
            <h2
              id={headingId}
              className="text-base font-semibold leading-6 tracking-tight text-foreground"
            >
              {title}
            </h2>
            {description && (
              <div className="text-sm leading-relaxed text-muted-foreground">{description}</div>
            )}
          </div>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </header>
      <div className="space-y-4 px-4 py-4 md:px-6 md:py-5">{children}</div>
    </section>
  );
}

/** One numbered step in an ordered checklist; render inside an `<ol>`. */
export function RuleActionTile({
  id,
  step,
  icon: Icon,
  title,
  description,
  children,
  tone,
  last,
}: {
  id?: string;
  step: number;
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  children: ReactNode;
  tone?: 'warning';
  last?: boolean;
}) {
  return (
    <li id={id} className={cn('relative flex min-w-0 scroll-mt-20 gap-3.5', !last && 'pb-4')}>
      {!last && (
        <span aria-hidden="true" className="absolute left-[13px] top-8 bottom-0 w-px bg-border" />
      )}
      <span
        aria-hidden="true"
        className={cn(
          'relative z-10 mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums shadow-2xs',
          tone === 'warning'
            ? 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            : 'border-border bg-background text-foreground'
        )}
      >
        {step}
      </span>
      <div
        className={cn(
          'min-w-0 flex-1 space-y-3 rounded-lg border border-border/80 bg-card p-4 transition-colors',
          tone === 'warning' && 'border-amber-500/35 bg-amber-500/[0.04]'
        )}
      >
        <div className="flex items-start gap-3">
          <div
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-md border',
              tone === 'warning'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                : 'border-border/80 bg-muted/40 text-muted-foreground'
            )}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-semibold tracking-tight text-foreground">{title}</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
          </div>
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </li>
  );
}
