'use client';

import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type Choice<T extends string = string> = {
  value: T;
  title: string;
  /** One plain sentence on what picking it does. */
  body?: ReactNode;
  disabled?: boolean;
};

/**
 * A short, mutually exclusive choice shown as cards, for options a person has to understand before picking
 * (a mode, a provider). Seven or fewer; a longer list wants SearchableSelect. A native radio group underneath,
 * so it submits with a plain form, is one tab stop with arrow keys, and is announced as a group.
 */
export default function ChoiceCards<T extends string>({
  name,
  legend,
  choices,
  value,
  defaultValue,
  onChange,
  columns = 3,
  disabled = false,
  className,
}: {
  name: string;
  legend: ReactNode;
  choices: ReadonlyArray<Choice<T>>;
  /** Controlled value; leave undefined for an uncontrolled group starting at `defaultValue`. */
  value?: T;
  defaultValue?: T;
  onChange?: (value: T) => void;
  columns?: 2 | 3;
  /** Disables every choice (a read-only view). */
  disabled?: boolean;
  className?: string;
}) {
  const [internal, setInternal] = useState<T | undefined>(defaultValue ?? choices[0]?.value);
  const current = value ?? internal;
  return (
    <fieldset className={cn('space-y-2', className)}>
      <legend className="text-sm font-medium">{legend}</legend>
      <div className={cn('grid gap-3', columns === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        {choices.map(choice => (
          <label
            key={choice.value}
            className={cn(
              'group relative flex items-start gap-3 rounded-xl border border-border/80 bg-card p-4 transition-all',
              'hover:border-foreground/25 hover:bg-muted/25',
              'has-[input:checked]:border-primary/70 has-[input:checked]:bg-primary/[0.04] has-[input:checked]:ring-1 has-[input:checked]:ring-primary/25 has-[input:checked]:shadow-2xs',
              'has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring has-[input:focus-visible]:ring-offset-2',
              choice.disabled || disabled
                ? 'cursor-not-allowed opacity-50 hover:border-border/80 hover:bg-card'
                : 'cursor-pointer'
            )}
          >
            <input
              type="radio"
              name={name}
              value={choice.value}
              checked={current === choice.value}
              disabled={choice.disabled || disabled}
              onChange={() => {
                setInternal(choice.value);
                onChange?.(choice.value);
              }}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-muted-foreground/40 bg-background transition-colors peer-checked:border-primary peer-checked:bg-primary peer-checked:[&>span]:opacity-100"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-primary-foreground opacity-0 transition-opacity" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold leading-snug text-foreground">
                {choice.title}
              </span>
              {choice.body && (
                <span className="mt-0.5 block text-xs leading-relaxed font-normal text-muted-foreground">
                  {choice.body}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
