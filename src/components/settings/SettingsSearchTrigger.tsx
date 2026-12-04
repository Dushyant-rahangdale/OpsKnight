'use client';

import { Search } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import { pageHeaderActionClass } from '@/components/patterns/PageHeader';
import { cn } from '@/lib/utils';

/** Opens the settings-only search (`CommandPalette`). ⌘K stays with the global console search. */
export const OPEN_SETTINGS_SEARCH_EVENT = 'opsknight:open-settings-search';

export default function SettingsSearchTrigger({
  tone = 'default',
  alwaysShowLabel = false,
  className,
}: {
  /** `inverse` for dark PageHeader surfaces, `default` for light or theme-matched surfaces. */
  tone?: 'default' | 'inverse';
  alwaysShowLabel?: boolean;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_SEARCH_EVENT))}
      className={cn(
        'gap-2',
        tone === 'default' && 'text-foreground hover:bg-muted',
        tone === 'inverse' && pageHeaderActionClass,
        className
      )}
    >
      <Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      <span className={cn(!alwaysShowLabel && tone === 'default' && 'sr-only sm:not-sr-only')}>
        Search settings
      </span>
    </Button>
  );
}
