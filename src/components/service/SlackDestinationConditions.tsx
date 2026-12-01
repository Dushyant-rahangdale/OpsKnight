'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/shadcn/button';
import { DESTINATION_PRIORITIES, DESTINATION_URGENCIES } from '@/lib/slack/destination-conditions';

type Props = {
  serviceId: string;
  channelId: string;
  channelName: string | null;
  priorities: string[];
  urgencies: string[];
  onSaved: () => void;
};

/** Empty selection = every incident. Saving never removes a card that is already posted. */
export default function SlackDestinationConditions({
  serviceId,
  channelId,
  channelName,
  priorities,
  urgencies,
  onSaved,
}: Props) {
  const [prio, setPrio] = useState<string[]>(priorities);
  const [urg, setUrg] = useState<string[]>(urgencies);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty =
    prio.slice().sort().join() !== priorities.slice().sort().join() ||
    urg.slice().sort().join() !== urgencies.slice().sort().join();

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter(v => v !== value) : [...list, value];

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/slack/destinations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId,
          channelId,
          channelName,
          priorities: prio,
          urgencies: urg,
        }),
      });
      if (!res.ok) throw new Error('Could not save the conditions.');
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the conditions.');
    } finally {
      setBusy(false);
    }
  };

  const chip = (label: string, on: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-10 min-w-10 items-center justify-center rounded-md border px-2 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:min-h-7 sm:min-w-0',
        on
          ? 'border-primary bg-primary/10 text-primary'
          : 'border-border bg-card text-muted-foreground hover:bg-muted'
      )}
    >
      {label}
    </button>
  );

  const channelLabel = `#${channelName ?? channelId}`;

  return (
    <div className="basis-full space-y-2 text-xs text-muted-foreground">
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label={`Priorities for ${channelLabel}`}
      >
        <span className="w-16 shrink-0">Priority</span>
        {DESTINATION_PRIORITIES.map(p => chip(p, prio.includes(p), () => setPrio(toggle(prio, p))))}
      </div>
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label={`Urgencies for ${channelLabel}`}
      >
        <span className="w-16 shrink-0">Urgency</span>
        {DESTINATION_URGENCIES.map(u => chip(u, urg.includes(u), () => setUrg(toggle(urg, u))))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1">
          None selected posts every incident. Changing this never removes a card already posted.
        </p>
        {dirty && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-10 sm:h-8"
            loading={busy}
            disabled={busy}
            onClick={() => void save()}
          >
            Save filters
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
