'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';

export function RerunInvestigationButton({
  incidentId,
  className,
}: {
  incidentId: string;
  className?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const handleRerun = async () => {
    setPending(true);
    setStatus(null);
    try {
      const response = await fetch(
        `/api/intelligence/incidents/${encodeURIComponent(incidentId)}/investigation`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }
      );
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setStatus({ ok: false, message: body?.error || 'Could not queue re-run.' });
        return;
      }
      setStatus({ ok: true, message: 'Investigation re-run queued.' });
      router.refresh();
    } catch {
      setStatus({ ok: false, message: 'Could not queue re-run.' });
    } finally {
      setPending(false);
    }
  };

  return (
    <div className={className ?? 'flex flex-wrap items-center gap-2'}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleRerun}
        disabled={pending}
      >
        <RotateCw className={`h-3.5 w-3.5 ${pending ? 'animate-spin' : ''}`} aria-hidden="true" />
        {pending ? 'Re-running…' : 'Re-run investigation'}
      </Button>
      {status && (
        <span
          role="status"
          className={`text-xs ${status.ok ? 'text-muted-foreground' : 'text-destructive'}`}
        >
          {status.message}
        </span>
      )}
    </div>
  );
}
