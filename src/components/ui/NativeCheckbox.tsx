import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Native `<input type="checkbox">` styled to match the shadcn `Checkbox` primitive.
 * Keeps standard HTML FormData submission and `.checked` semantics intact for server-action forms.
 */
export const NativeCheckbox = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>
>(({ className, ...props }, ref) => (
  <span className={cn('relative inline-flex shrink-0 items-center justify-center', className)}>
    <input ref={ref} type="checkbox" className="peer sr-only" {...props} />
    <span
      aria-hidden="true"
      className={cn(
        'flex h-4 w-4 items-center justify-center rounded-[4px] border border-muted-foreground/45 bg-background text-primary-foreground shadow-2xs transition-colors',
        'peer-checked:border-primary peer-checked:bg-primary peer-checked:[&>svg]:opacity-100',
        'peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2',
        'peer-disabled:cursor-not-allowed peer-disabled:opacity-50'
      )}
    >
      <Check className="h-3 w-3 opacity-0 transition-opacity" strokeWidth={3} />
    </span>
  </span>
));

NativeCheckbox.displayName = 'NativeCheckbox';
