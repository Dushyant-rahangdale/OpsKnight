'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

export type LinkTabItem = { href: string; label: string; icon?: ReactNode };

const iconSlot = 'flex shrink-0 items-center [&_svg]:h-4 [&_svg]:w-4';

/**
 * Navigation that looks and behaves like `DetailTabs` but moves between URLs (pages or `#section`
 * anchors): single horizontal scrollable strip on small viewports, wraps cleanly from `md` up.
 * Links stay real links, work without JavaScript, and keep `aria-current`.
 */
export function LinkTabs({
  items,
  activeHref,
  label,
  compact = false,
  className,
}: {
  items: readonly LinkTabItem[];
  activeHref: string | null;
  /** Names the navigation landmark. */
  label: string;
  compact?: boolean;
  className?: string;
}) {
  const current = items.find(item => item.href === activeHref) ?? items[0];
  const activeLinkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const el = activeLinkRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'auto', inline: 'center', block: 'nearest' });
    }
  }, [activeHref]);

  if (!current) return null;
  const currentValue = (href: string) =>
    href !== activeHref ? undefined : href.startsWith('#') ? 'location' : 'page';
  return (
    <nav aria-label={label} className={cn('min-w-0', className)}>
      <div className="overflow-x-auto scrollbar-none rounded-xl border border-border/80 bg-muted/60 p-1">
        <ul className="flex flex-nowrap items-center gap-1 md:flex-wrap">
          {items.map(item => {
            const active = item.href === activeHref;
            return (
              <li key={item.href} className="shrink-0">
                <Link
                  ref={active ? activeLinkRef : undefined}
                  href={item.href}
                  aria-current={currentValue(item.href)}
                  className={cn(
                    'group inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg font-medium transition-colors duration-150 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                    compact ? 'gap-1.5 px-2.5 text-xs md:min-h-8' : 'gap-2 px-3 text-sm md:min-h-9',
                    active
                      ? 'bg-card text-foreground ring-1 ring-border'
                      : 'text-muted-foreground hover:bg-background/60 hover:text-foreground'
                  )}
                >
                  {item.icon && (
                    <span
                      className={cn(
                        iconSlot,
                        active
                          ? 'text-foreground'
                          : 'text-muted-foreground group-hover:text-foreground'
                      )}
                      aria-hidden="true"
                    >
                      {item.icon}
                    </span>
                  )}
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

/**
 * Sticky "On this page" bar for a page of anchored sections. The active link follows the section in
 * view; without IntersectionObserver (or before anything scrolls) the first section is active.
 */
export function SectionLinkTabs({
  sections,
}: {
  sections: readonly { id: string; label: string }[];
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const ids = sections.map(section => section.id).join(' ');

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const targets = ids
      .split(' ')
      .map(id => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (targets.length === 0) return;
    // A section counts as current while it crosses the band just under the sticky bar.
    const observer = new IntersectionObserver(
      entries => {
        const hit = entries.find(entry => entry.isIntersecting);
        if (hit) setActiveId(hit.target.id);
      },
      { rootMargin: '-20% 0px -70% 0px' }
    );
    targets.forEach(target => observer.observe(target));
    return () => observer.disconnect();
  }, [ids]);

  return (
    <div className="sticky top-0 z-20 -mx-1 border-b border-border/60 bg-background/95 px-1 py-1.5 backdrop-blur-sm supports-backdrop-filter:bg-background/85">
      <LinkTabs
        compact
        label="On this page"
        items={sections.map(section => ({ href: `#${section.id}`, label: section.label }))}
        activeHref={`#${activeId ?? sections[0]?.id ?? ''}`}
      />
    </div>
  );
}
