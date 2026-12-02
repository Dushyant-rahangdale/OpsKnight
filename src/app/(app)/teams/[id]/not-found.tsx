import Link from 'next/link';
import { Users } from 'lucide-react';
import { EmptyState } from '@/components/patterns';
import { Button } from '@/components/ui/shadcn/button';

/** A deleted or unknown team renders inside the app shell instead of falling through to the root. */
export default function TeamNotFound() {
  return (
    <div className="p-6">
      <EmptyState
        variant="simple"
        icon={<Users className="h-6 w-6" aria-hidden />}
        title="Team not found"
        description="It may have been deleted, or you may not have access to it."
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/teams">Back to teams</Link>
          </Button>
        }
      />
    </div>
  );
}
