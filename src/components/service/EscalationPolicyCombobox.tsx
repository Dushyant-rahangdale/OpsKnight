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
import { Shield, ChevronsUpDown, Check, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';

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
              'h-10 w-full justify-between bg-background px-3 text-sm font-normal hover:bg-accent/40 sm:h-9',
              !selectedPolicy && 'text-muted-foreground'
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Shield
                aria-hidden="true"
                className={cn(
                  'h-4 w-4 shrink-0',
                  selectedPolicy ? 'text-primary' : 'text-muted-foreground'
                )}
              />
              <span className="truncate text-foreground">
                {selectedPolicy ? selectedPolicy.name : placeholder}
              </span>
            </div>
            <ChevronsUpDown aria-hidden="true" className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>

        <PopoverContent
          className="w-(--radix-popover-trigger-width) min-w-[min(320px,calc(100vw-2rem))] p-0"
          align="start"
        >
          <Command className="rounded-md">
            <CommandInput
              placeholder="Search escalation policies..."
              className="h-10 text-sm"
              aria-label="Search escalation policies"
            />
            <CommandList className="max-h-[260px] p-1">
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
                  className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <div>
                      <div className="font-medium text-foreground">No Policy Attached</div>
                      <div className="text-xs text-muted-foreground">
                        Alerts will not page anyone on call.
                      </div>
                    </div>
                  </div>
                  {!value && (
                    <Check aria-hidden="true" className="ml-2 h-4 w-4 shrink-0 text-primary" />
                  )}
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
                        className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="min-w-0">
                            <div className="font-medium text-foreground truncate">{p.name}</div>
                            {p.description && (
                              <div className="truncate text-xs text-muted-foreground">
                                {p.description}
                              </div>
                            )}
                          </div>
                        </div>
                        {isSelected && (
                          <Check
                            aria-hidden="true"
                            className="ml-2 h-4 w-4 shrink-0 text-primary"
                          />
                        )}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}
            </CommandList>

            <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/30 p-2">
              <span className="text-xs text-muted-foreground">
                {policies.length} total {policies.length === 1 ? 'policy' : 'policies'}
              </span>
              <Link
                href="/policies"
                className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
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
