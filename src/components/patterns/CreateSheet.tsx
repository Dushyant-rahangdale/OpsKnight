'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/shadcn/sheet';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';

export const heroPrimaryActionClass =
  'h-9 gap-1.5 bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 shadow-2xs transition-colors hover:bg-white dark:bg-zinc-200 dark:text-zinc-950 dark:hover:bg-zinc-100 shrink-0 select-none cursor-pointer';

export function useCreateParamState(defaultOpen = false): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(defaultOpen);
  const [syncedDefaultOpen, setSyncedDefaultOpen] = useState(defaultOpen);

  if (syncedDefaultOpen !== defaultOpen) {
    setSyncedDefaultOpen(defaultOpen);
    setOpen(defaultOpen);
  }

  const onOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('create')) {
        url.searchParams.delete('create');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    }
  }, []);

  return [open, onOpenChange];
}

export type HeroCreateSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerLabel: string;
  triggerIcon?: ReactNode;
  triggerClassName?: string;
  trigger?: ReactNode;
  title: string;
  description: string;
  icon?: ReactNode;
  sheetClassName?: string;
  children: ReactNode;
};

export function HeroCreateSheet({
  open,
  onOpenChange,
  triggerLabel,
  triggerIcon,
  triggerClassName,
  trigger,
  title,
  description,
  sheetClassName,
  children,
}: HeroCreateSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        {trigger ?? (
          <Button type="button" size="sm" className={cn(heroPrimaryActionClass, triggerClassName)}>
            {triggerIcon ?? <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
            <span>{triggerLabel}</span>
          </Button>
        )}
      </SheetTrigger>
      <SheetContent
        side="right"
        className={cn(
          'flex w-full flex-col gap-0 overflow-hidden border-0 bg-card p-0 text-card-foreground sm:inset-y-3 sm:right-3 sm:h-[calc(100dvh-1.5rem)] sm:max-w-[480px] sm:rounded-lg sm:border sm:border-border sm:shadow-2xl',
          sheetClassName
        )}
      >
        <SheetHeader className="shrink-0 space-y-1 border-b border-border bg-card px-5 py-4 pr-12 text-left sm:px-6">
          <SheetTitle className="text-[15px] font-semibold tracking-tight text-foreground">
            {title}
          </SheetTitle>
          <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </SheetDescription>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}
