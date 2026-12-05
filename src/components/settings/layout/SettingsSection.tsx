'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';

interface SettingsSectionProps {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** Optional leading icon rendered inside a crisp frame beside the section title. */
  icon?: React.ReactNode;
  /** Optional inline badge pill rendered right next to the heading. */
  badge?: React.ReactNode;
  /** Section-level actions, right-aligned in the header (one primary at most). */
  action?: React.ReactNode;
  /** Save bar or summary; sits on a muted band under the content. */
  footer?: React.ReactNode;
  /** Anchor id, e.g. for deep links from the settings search. */
  id?: string;
  /** Match the page outline: `h2` under the page `h1`, `h3` inside a tab panel with its own `h2`. */
  headingLevel?: 'h2' | 'h3';
  /** `danger` frames irreversible actions (delete, revoke all, reset). */
  tone?: 'default' | 'danger';
  contentClassName?: string;
}

/** The settings section card: icon, title, one-line description, actions, content and footer. */
export function SettingsSection({
  title,
  description,
  children,
  className,
  icon,
  badge,
  action,
  footer,
  id,
  headingLevel: Heading = 'h2',
  tone = 'default',
  contentClassName,
}: SettingsSectionProps) {
  const headingId = useId();
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={cn(
        'scroll-mt-24 overflow-hidden rounded-xl border border-border/90 bg-card text-card-foreground shadow-2xs',
        tone === 'danger' && 'border-rose-300/80 dark:border-rose-500/35',
        className
      )}
    >
      <div
        className={cn(
          'flex flex-col justify-between gap-3 border-b border-border/80 bg-muted/25 px-4 py-4 sm:flex-row sm:items-start sm:gap-4 md:px-6 dark:bg-muted/15',
          tone === 'danger' && 'border-rose-200/80 bg-rose-500/[0.04] dark:border-rose-500/20'
        )}
      >
        <div className="flex min-w-0 items-start gap-3">
          {icon && (
            <div
              aria-hidden="true"
              className={cn(
                'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border shadow-2xs',
                tone === 'danger'
                  ? 'border-rose-200 bg-rose-500/10 text-rose-600 dark:border-rose-500/30 dark:text-rose-300'
                  : 'border-border/80 bg-background/90 text-muted-foreground'
              )}
            >
              {icon}
            </div>
          )}
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Heading
                id={headingId}
                className={cn(
                  'text-base font-semibold leading-6 tracking-tight text-foreground',
                  tone === 'danger' && 'text-rose-700 dark:text-rose-300'
                )}
              >
                {title}
              </Heading>
              {badge}
            </div>
            {description && (
              <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
                {description}
              </p>
            )}
          </div>
        </div>
        {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
      </div>

      <div className={cn('px-4 md:px-6', contentClassName)}>{children}</div>

      {footer && (
        <div className="border-t border-border/80 bg-muted/25 px-4 py-3 md:px-6 dark:bg-muted/15">
          {footer}
        </div>
      )}
    </section>
  );
}
