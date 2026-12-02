'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { interpretAnalyticsQueryAction } from '@/app/(app)/insights/helper-actions';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { ANALYTICS_QUERY_MAX_CHARS } from '@/lib/intelligence/helpers/analytics-query';
import { openSquire, squireAvailable } from '@/components/squire/squire-bus';

/**
 * "Show me high-urgency incidents on checkout this month": turns one sentence into the filter bar's own
 * settings and navigates there. Nothing is sent until the person submits.
 */
export default function AnalyticsAsk() {
  const inputId = useId();
  const router = useRouter();
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  // A question that is not a filter ("what was the last incident?") goes to Squire instead of a dead end.
  const [unfiltered, setUnfiltered] = useState('');
  const [pending, startTransition] = useTransition();

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (text.trim().length < 3 || pending) return;
    setMessage('');
    setUnfiltered('');
    startTransition(async () => {
      const result = await interpretAnalyticsQueryAction(text).catch(() => null);
      if (!result || Object.keys(result.filters).length === 0) {
        // Squire may be switched off; then there is nothing to hand the question to.
        const squire = squireAvailable();
        setMessage(
          `That is not a filter for these charts. Name a service, team, urgency or period${squire ? ', or ask Squire' : ''}.`
        );
        if (squire) setUnfiltered(text.trim());
        return;
      }
      router.push(result.href);
    });
  };

  return (
    <form onSubmit={submit} className="space-y-1.5" role="search" aria-label="Filter by question">
      <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
        Ask in plain words
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={inputId}
          value={text}
          maxLength={ANALYTICS_QUERY_MAX_CHARS}
          onChange={event => setText(event.target.value)}
          placeholder="e.g. high urgency incidents on checkout in the last 30 days"
          className="min-h-11"
        />
        <Button type="submit" className="min-h-11" disabled={pending || text.trim().length < 3}>
          {pending ? 'Reading…' : 'Apply'}
        </Button>
      </div>
      {message && (
        <div
          aria-live="polite"
          className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
        >
          <p>{message}</p>
          {unfiltered && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11"
              onClick={() => openSquire(unfiltered)}
            >
              Ask Squire
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
