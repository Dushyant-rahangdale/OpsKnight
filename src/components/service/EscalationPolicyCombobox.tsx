'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/shadcn/command';
import { Button } from '@/components/ui/shadcn/button';
import { Shield, BellOff, ChevronDown, Check, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import TruncatedText from '@/components/patterns/TruncatedText';

export interface EscalationPolicyOption {
  id: string;
  name: string;
  description?: string | null;
}

interface EscalationPolicyComboboxProps {
  policies: EscalationPolicyOption[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  name?: string;
  id?: string;
  className?: string;
  placeholder?: string;
}

export default function EscalationPolicyCombobox({
  policies,
  value,
  onChange,
  disabled = false,
  name = 'escalationPolicyId',
  id = 'escalationPolicyId',
  className,
  placeholder = 'No Policy Attached (Unassigned)',
}: EscalationPolicyComboboxProps) {
  const [open, setOpen] = useState(false);

  const selectedPolicy = policies.find(p => p.id === value);

  return (
    <div className={cn('relative w-full', className)}>
      {/* Form-bound element for FormData collection & label association */}
      <input
        type="text"
        id={id}
        name={name}
        value={value}
        readOnly
        disabled={disabled}
        tabIndex={-1}
        className="sr-only"
      />

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-label="Choose policy"
            data-testid="escalation-policy-trigger"
            disabled={disabled}
            className={cn(
              'h-10 w-full justify-between bg-background px-3 text-sm font-normal transition-colors hover:border-foreground/25 sm:h-9',
              open && 'border-foreground/35 ring-2 ring-ring/15',
              !selectedPolicy && 'text-muted-foreground'
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Shield
                aria-hidden="true"
                className={cn(
                  'h-3.5 w-3.5 shrink-0',
                  selectedPolicy ? 'text-foreground' : 'text-muted-foreground'
                )}
              />
              <TruncatedText
                text={selectedPolicy ? selectedPolicy.name : placeholder}
                className={cn(
                  selectedPolicy ? 'font-medium text-foreground' : 'text-muted-foreground'
                )}
              />
            </div>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'ml-2 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                open && 'rotate-180 text-foreground'
              )}
            />
          </Button>
        </PopoverTrigger>

        <PopoverContent
          sideOffset={6}
          className="pointer-events-auto w-(--radix-popover-trigger-width) min-w-[min(320px,calc(100vw-2rem))] overflow-hidden rounded-lg border border-border bg-popover p-0 text-popover-foreground shadow-xl"
          align="start"
        >
          <Command className="rounded-lg">
            <CommandInput
              placeholder="Search escalation policies..."
              className="h-9 text-xs"
              aria-label="Search escalation policies"
            />
            <CommandList
              className="max-h-[260px] overflow-y-auto overscroll-contain p-1"
              onWheel={event => event.stopPropagation()}
              onTouchMove={event => event.stopPropagation()}
            >
              <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
                No escalation policies found.
              </CommandEmpty>

              <CommandGroup heading="Routing">
                <CommandItem
                  value="none unassigned no policy attached default"
                  onSelect={() => {
                    onChange('');
                    setOpen(false);
                  }}
                  className="flex cursor-pointer items-center justify-between gap-2.5 rounded-md px-2.5 py-2"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-muted/60 text-muted-foreground">
                      <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">No Policy Attached</div>
                      <div className="truncate text-2xs text-muted-foreground">
                        Alerts will not page anyone on call.
                      </div>
                    </div>
                  </div>
                  <Check
                    aria-hidden="true"
                    className={cn(
                      'h-3.5 w-3.5 shrink-0 text-foreground transition-opacity',
                      !value ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                </CommandItem>
              </CommandGroup>

              {policies.length > 0 && (
                <CommandGroup heading={`Policies (${policies.length})`}>
                  {policies.map(p => {
                    const isSelected = p.id === value;
                    return (
                      <CommandItem
                        key={p.id}
                        value={`${p.name} ${p.description || ''}`}
                        onSelect={() => {
                          onChange(p.id);
                          setOpen(false);
                        }}
                        className="flex cursor-pointer items-center justify-between gap-2.5 rounded-md px-2.5 py-2"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-muted/60 text-foreground">
                            <Shield
                              className="h-3.5 w-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </span>
                          <div className="min-w-0 flex-1">
                            <TruncatedText
                              text={p.name}
                              side="right"
                              className="text-xs font-medium text-foreground"
                            />
                            {p.description && (
                              <TruncatedText
                                text={p.description}
                                side="right"
                                className="text-2xs text-muted-foreground"
                              />
                            )}
                          </div>
                        </div>
                        <Check
                          aria-hidden="true"
                          className={cn(
                            'h-3.5 w-3.5 shrink-0 text-foreground transition-opacity',
                            isSelected ? 'opacity-100' : 'opacity-0'
                          )}
                        />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}
            </CommandList>

            <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/25 px-3 py-2">
              <span className="text-2xs text-muted-foreground">
                {policies.length} total {policies.length === 1 ? 'policy' : 'policies'}
              </span>
              <Link
                href="/policies"
                className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setOpen(false)}
              >
                Manage policies <ArrowRight aria-hidden="true" className="h-3 w-3" />
              </Link>
            </div>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
