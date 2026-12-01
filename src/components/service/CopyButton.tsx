'use client';

import { logger } from '@/lib/logger';
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

type CopyButtonProps = {
  text: string;
  className?: string;
  /** Accessible name, e.g. "Copy webhook URL". Defaults to "Copy". */
  label?: string;
};

export default function CopyButton({ text, className, label = 'Copy' }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      if (err instanceof Error) {
        logger.error('Failed to copy', { error: err.message });
      } else {
        logger.error('Failed to copy', { error: String(err) });
      }
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? 'Copied' : label}
      className={cn(
        'inline-flex min-h-10 sm:min-h-0 cursor-pointer select-none items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
        copied
          ? 'border-status-ok/40 bg-status-ok/15 text-status-ok'
          : 'border-border bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground',
        className
      )}
    >
      {copied ? (
        <Check className="h-3 w-3" aria-hidden="true" />
      ) : (
        <Copy className="h-3 w-3" aria-hidden="true" />
      )}
      <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
