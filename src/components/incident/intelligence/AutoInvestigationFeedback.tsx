'use client';

import { useActionState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import {
  rateAutoInvestigation,
  type AutoInvestigationFeedbackState,
} from '@/app/(app)/incidents/[id]/intelligence-actions';
import { Button } from '@/components/ui/shadcn/button';

const initial: AutoInvestigationFeedbackState = { ok: false, message: '' };

/** Was the automatic investigation useful? Feeds quality reporting and binding confidence. */
export function AutoInvestigationFeedback({
  incidentId,
  current,
}: {
  incidentId: string;
  current: string | null;
}) {
  const [state, action, pending] = useActionState(
    rateAutoInvestigation.bind(null, incidentId),
    initial
  );
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">Was this useful?</span>
      <Button
        type="submit"
        name="verdict"
        value="HELPFUL"
        size="sm"
        variant={current === 'HELPFUL' ? 'secondary' : 'outline'}
        disabled={pending}
        aria-pressed={current === 'HELPFUL'}
      >
        <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
        Helpful
      </Button>
      <Button
        type="submit"
        name="verdict"
        value="NOT_HELPFUL"
        size="sm"
        variant={current === 'NOT_HELPFUL' ? 'secondary' : 'outline'}
        disabled={pending}
        aria-pressed={current === 'NOT_HELPFUL'}
      >
        <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
        Not helpful
      </Button>
      {state.message && (
        <span role="status" className={state.ok ? 'text-muted-foreground' : 'text-destructive'}>
          {state.message}
        </span>
      )}
    </form>
  );
}
