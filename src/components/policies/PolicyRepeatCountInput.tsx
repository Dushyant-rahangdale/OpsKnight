'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/shadcn/input';

export const POLICY_REPEAT_COUNT_ERROR = 'Repeat policy must be a whole number from 0 to 9.';

/** The repeat field's rule (matches the server's): a whole number from 0 to 9, never empty. */
export function policyRepeatCountError(value: string): string | null {
  return /^[0-9]$/.test(value.trim()) ? null : POLICY_REPEAT_COUNT_ERROR;
}

/**
 * The policy's repeat count with inline validation: an invalid value is explained under the field
 * and blocks the form's submit (through the field's validity), instead of only a browser tooltip.
 */
export default function PolicyRepeatCountInput({ defaultValue }: { defaultValue: number }) {
  const [error, setError] = useState<string | null>(null);
  const check = (input: HTMLInputElement) => {
    // A number input reports non-numeric text as an empty value plus badInput.
    const message = input.validity.badInput
      ? POLICY_REPEAT_COUNT_ERROR
      : policyRepeatCountError(input.value);
    input.setCustomValidity(message ?? '');
    setError(message);
  };
  return (
    <>
      <Input
        id="policy-repeat-count"
        name="repeatCount"
        type="number"
        inputMode="numeric"
        min={0}
        max={9}
        step={1}
        required
        defaultValue={defaultValue}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'policy-repeat-count-error' : 'policy-repeat-count-help'}
        className="text-xs h-9 w-24"
        onChange={event => check(event.currentTarget)}
        onInvalid={event => {
          // Show the message inline rather than the native bubble.
          event.preventDefault();
          check(event.currentTarget);
          event.currentTarget.focus();
        }}
      />
      {error ? (
        <p
          id="policy-repeat-count-error"
          role="alert"
          className="text-xs text-red-600 dark:text-red-400"
        >
          {error}
        </p>
      ) : null}
    </>
  );
}
