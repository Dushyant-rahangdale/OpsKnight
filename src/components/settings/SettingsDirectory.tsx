import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { SettingsNavSection } from '@/components/settings/navConfig';
import type { IntegrationStatus } from '@/components/settings/integrations/load-integration-states';
import { getSettingsItemIcon } from '@/components/settings/settings-icons';
import { settingsSectionHref } from '@/components/settings/settings-breadcrumbs';
import { cn } from '@/lib/utils';

export type DirectorySection = Omit<SettingsNavSection, 'items'> & {
  items: SettingsNavSection['items'];
};

function QuietStatusIndicator({
  state,
  label,
}: {
  state: IntegrationStatus['state'];
  label: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium tabular-nums">
      <span
        aria-hidden="true"
        className={cn(
          'h-1.5 w-1.5 shrink-0 rounded-full',
          state === 'connected' && 'bg-status-ok',
          state === 'error' && 'bg-status-elevated',
          state === 'not_connected' && 'bg-muted-foreground/45'
        )}
      />
      <span
        className={cn(
          state === 'connected' && 'text-status-ok-deep dark:text-emerald-300',
          state === 'error' && 'text-status-elevated-deep dark:text-amber-300',
          state === 'not_connected' && 'text-muted-foreground'
        )}
      >
        {label}
      </span>
    </span>
  );
}

/**
 * Server-rendered settings directory arranged as hairline-delimited architectural sections
 * matching OpsKnight's flat-at-rest surface grammar.
 */
export function SettingsDirectory({
  sections,
  itemStatuses,
  showAllIntegrationsLink,
}: {
  sections: DirectorySection[];
  itemStatuses: Record<string, IntegrationStatus>;
  showAllIntegrationsLink: boolean;
}) {
  return (
    <div className="space-y-6">
      {sections.map(section => {
        const headingId = `settings-section-${section.id}`;
        const isIntegrations = section.id === 'integrations';
        const needsSymmetryCell = section.items.length % 2 === 1;

        return (
          <section
            key={section.id}
            id={section.id}
            aria-labelledby={headingId}
            className="scroll-mt-24 space-y-2.5"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-0.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2
                    id={headingId}
                    className="text-sm font-semibold tracking-tight text-foreground"
                  >
                    {section.label}
                  </h2>
                  <span className="text-xs font-medium tabular-nums text-muted-foreground">
                    {section.items.length}
                  </span>
                </div>
                {section.description && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{section.description}</p>
                )}
              </div>
              {isIntegrations && showAllIntegrationsLink && (
                <Link
                  href={settingsSectionHref(section.id)}
                  prefetch={false}
                  className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  All integrations
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>

            <ul className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2">
              {section.items.map(item => {
                const ItemIcon = getSettingsItemIcon(item.id);
                const status = itemStatuses[item.id];

                return (
                  <li key={item.id} className="min-w-0 bg-card">
                    <Link
                      href={item.href}
                      prefetch={false}
                      className="group flex h-full items-start justify-between gap-3 bg-card px-4 py-3.5 transition-colors duration-150 hover:bg-muted/50 focus-visible:relative focus-visible:z-10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-muted"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <ItemIcon
                          className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                            <span className="text-sm font-medium text-foreground">
                              {item.label}
                            </span>
                            {(status || item.badge) && (
                              <span className="inline-flex items-center gap-2">
                                {status && (
                                  <QuietStatusIndicator state={status.state} label={status.label} />
                                )}
                                {item.badge && (
                                  <span className="text-2xs font-medium text-muted-foreground/80">
                                    {item.badge}
                                  </span>
                                )}
                              </span>
                            )}
                          </div>
                          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {item.description}
                          </p>
                        </div>
                      </div>
                      <ChevronRight
                        className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/60 transition-[transform,color] duration-150 group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none"
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                );
              })}
              {needsSymmetryCell && (
                <li aria-hidden="true" className="hidden bg-card/60 sm:block" />
              )}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
