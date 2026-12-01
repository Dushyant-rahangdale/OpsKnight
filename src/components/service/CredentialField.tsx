import type { ReactNode } from 'react';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import CopyButton from '@/components/service/CopyButton';

/** A read-only connection value (URL, key, header) with its label, a copy button and an optional hint. */
export function CredentialField({
  id,
  label,
  value,
  icon,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  icon?: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label
          htmlFor={id}
          className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
        >
          {icon}
          {label}
        </Label>
        <CopyButton text={value} />
      </div>
      <Input
        id={id}
        readOnly
        value={value}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="h-9 truncate bg-muted/40 font-mono text-xs"
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
