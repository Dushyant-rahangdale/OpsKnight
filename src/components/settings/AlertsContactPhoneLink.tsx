'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import { notify } from '@/lib/toast';

/**
 * A signed link that opens the card on a phone without signing in there. It is valid for ten
 * minutes; Refresh signs a new one.
 */
export default function AlertsContactPhoneLink({ url }: { url: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      notify.success('Link copied. Send it to your phone and open it within 10 minutes.');
    } catch {
      notify.error('Could not copy. Select the link and copy it instead.');
    }
  };

  return (
    <div className="space-y-2">
      <label htmlFor="alerts-contact-phone-link" className="text-sm font-medium">
        On a computer? Open this link on your phone
      </label>
      <div className="flex gap-2">
        <input
          id="alerts-contact-phone-link"
          readOnly
          value={url}
          onFocus={event => event.currentTarget.select()}
          className="h-9 min-w-0 flex-1 rounded-md border bg-muted/40 px-3 font-mono text-xs"
        />
        <Button type="button" variant="outline" size="sm" className="gap-1" onClick={copy}>
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          Copy
        </Button>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 gap-1 px-2 text-xs text-muted-foreground"
        disabled={isPending}
        onClick={() => startTransition(() => router.refresh())}
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        Valid for 10 minutes · Get a new link
      </Button>
    </div>
  );
}
