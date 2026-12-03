'use client';

import { useActionState } from 'react';
import {
  reviewServiceDependenciesAction,
  type DependencyReviewState,
} from '@/app/(app)/services/[id]/intelligence/actions';
import { Button } from '@/components/ui/shadcn/button';

/**
 * Approve all / reject all for the suggestions listed on the service page. Posts their ids to one server
 * action that reviews each with the same checks as a single review; the server re-renders the list.
 */
export default function DependencyBatchReview({
  serviceId,
  dependencyIds,
}: {
  serviceId: string;
  dependencyIds: readonly string[];
}) {
  const [state, formAction, pending] = useActionState<DependencyReviewState, FormData>(
    reviewServiceDependenciesAction,
    null
  );
  const count = dependencyIds.length;
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="serviceId" value={serviceId} />
      {dependencyIds.map(id => (
        <input key={id} type="hidden" name="dependencyId" value={id} />
      ))}
      <Button
        type="submit"
        name="decision"
        value="APPROVE"
        size="sm"
        variant="outline"
        disabled={pending}
        className="min-h-11 sm:min-h-9"
        aria-label={`Approve all ${count} suggested dependencies`}
      >
        Approve all
      </Button>
      <Button
        type="submit"
        name="decision"
        value="REJECT"
        size="sm"
        variant="ghost"
        disabled={pending}
        className="min-h-11 sm:min-h-9"
        aria-label={`Reject all ${count} suggested dependencies`}
      >
        Reject all
      </Button>
      {state?.message && (
        <span
          role={state.ok ? 'status' : 'alert'}
          className={state.ok ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}
        >
          {state.message}
        </span>
      )}
    </form>
  );
}
