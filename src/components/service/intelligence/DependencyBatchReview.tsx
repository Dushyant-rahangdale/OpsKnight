'use client';

import { useTransition } from 'react';
import { reviewServiceDependenciesAction } from '@/app/(app)/services/[id]/intelligence/actions';
import { Button } from '@/components/ui/shadcn/button';
import { notify } from '@/lib/toast';

/**
 * Approve all / reject all for the suggestions listed on the service page. Posts their ids to one server
 * action that reviews each with the same checks as a single review; the server re-renders the list. The
 * outcome is a toast, because the re-rendered list may no longer show these buttons.
 */
export default function DependencyBatchReview({
  serviceId,
  dependencyIds,
}: {
  serviceId: string;
  dependencyIds: readonly string[];
}) {
  const [pending, startTransition] = useTransition();
  const count = dependencyIds.length;

  const review = (decision: 'APPROVE' | 'REJECT') =>
    startTransition(async () => {
      const form = new FormData();
      form.set('serviceId', serviceId);
      form.set('decision', decision);
      for (const id of dependencyIds) form.append('dependencyId', id);
      const result = await reviewServiceDependenciesAction(null, form).catch(() => null);
      if (!result) return void notify.error('Unable to save. Refresh and try again.');
      // Some saved and some refused (a loop) is a warning, so the refusal is not read as success.
      if (result.message.includes('skipped')) notify.warning(result.message);
      else if (result.ok) notify.success(result.message);
      else notify.error(result.message);
    });

  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy={pending}>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={pending}
        className="min-h-11 sm:min-h-9"
        aria-label={`Approve all ${count} suggested dependencies`}
        onClick={() => review('APPROVE')}
      >
        {pending ? 'Saving…' : 'Approve all'}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={pending}
        className="min-h-11 sm:min-h-9"
        aria-label={`Reject all ${count} suggested dependencies`}
        onClick={() => review('REJECT')}
      >
        Reject all
      </Button>
    </div>
  );
}
