'use client';

import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import {
  announcementDraftAvailableAction,
  draftAnnouncementAction,
} from '@/app/(app)/settings/status-pages/helper-actions';
import { Button } from '@/components/ui/shadcn/button';

/**
 * "Draft from a description" in the announcement form: a few words in, a title and message out. It only fills
 * the form, which is still reviewed and published as usual. Renders nothing while AI or small helpers are off.
 */
export default function AnnouncementDraftFromNotes({
  statusPageId,
  type,
  serviceIds,
  businessServiceIds,
  onDraft,
}: {
  statusPageId: string;
  type: string;
  serviceIds: string[];
  businessServiceIds: string[];
  onDraft: (draft: { title: string; message: string }) => void;
}) {
  const [available, setAvailable] = useState(false);
  const [notes, setNotes] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');

  useEffect(() => {
    let current = true;
    announcementDraftAvailableAction()
      .then(on => current && setAvailable(on))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  if (!available) return null;
  const draft = () => {
    if (notes.trim().length < 3 || state === 'loading') return;
    setState('loading');
    draftAnnouncementAction({ statusPageId, type, notes, serviceIds, businessServiceIds })
      .then(result => {
        if (!result) return setState('failed');
        onDraft(result);
        setState('idle');
      })
      .catch(() => setState('failed'));
  };
  return (
    <div className="space-y-2" data-testid="announcement-draft-from-notes">
      <label htmlFor="announcement-notes" className="block text-xs font-semibold text-foreground">
        Draft from a description
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="announcement-notes"
          value={notes}
          maxLength={1000}
          onChange={event => setNotes(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              draft();
            }
          }}
          placeholder="e.g. DB upgrade Sunday 02:00–04:00 UTC, checkout may be slow"
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-hidden focus:ring-2 focus:ring-primary/20"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5 self-start sm:self-auto"
          disabled={state === 'loading' || notes.trim().length < 3}
          onClick={draft}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          {state === 'loading' ? 'Drafting…' : 'Draft'}
        </Button>
      </div>
      <p aria-live="polite" className="text-xs text-muted-foreground">
        {state === 'failed'
          ? 'Could not draft this one. Write it yourself or try again.'
          : 'Fills the title and message below for you to review. Choose the type and services first.'}
      </p>
    </div>
  );
}
