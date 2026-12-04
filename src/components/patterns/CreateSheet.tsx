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
  'h-9 gap-1.5 bg-white px-3.5 text-xs font-semibold text-zinc-950 shadow-2xs transition-colors hover:bg-zinc-100 shrink-0 select-none cursor-pointer';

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
  title,
  description,
  icon,
  sheetClassName,
  children,
}: HeroCreateSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button type="button" size="sm" className={cn(heroPrimaryActionClass, triggerClassName)}>
          {triggerIcon ?? <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
          <span>{triggerLabel}</span>
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className={cn('flex w-full flex-col gap-0 p-0 sm:max-w-lg', sheetClassName)}
      >
        <SheetHeader className="border-b border-border px-6 py-5 pr-12 text-left">
          <div className="flex items-center gap-3">
            {icon && (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                {icon}
              </div>
            )}
            <div className="min-w-0">
              <SheetTitle className="text-lg font-semibold">{title}</SheetTitle>
              <SheetDescription className="text-xs text-muted-foreground">
                {description}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}
