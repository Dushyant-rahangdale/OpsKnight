'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog';
import { notify } from '@/lib/toast';

export type SetMajorIncidentInput = { major: boolean; takeCommand?: boolean };

/** Confirms declaring (or standing down) a major incident; declaring can also take the commander role. */
export default function MajorIncidentDialog({
  open,
  onOpenChange,
  isMajor,
  canTakeCommand,
  onSetMajor,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isMajor: boolean;
  /** Offered while nobody else holds the commander role and the viewer may take it. */
  canTakeCommand: boolean;
  onSetMajor: (input: SetMajorIncidentInput) => Promise<{ ok: true; changed: boolean } | { ok: false; error: string }>;
}) {
  const router = useRouter();
  const [takeCommand, setTakeCommand] = useState(canTakeCommand);
  const [pending, startTransition] = useTransition();

  const confirm = () =>
    startTransition(async () => {
      try {
        const result = await onSetMajor({
          major: !isMajor,
          ...(isMajor ? {} : { takeCommand: canTakeCommand && takeCommand }),
        });
        if (!result.ok) {
          notify.error(result.error);
          return;
        }
        if (!result.changed) notify.info(isMajor ? 'Already stood down' : 'Already a major incident');
        else notify.success(isMajor ? 'Major incident stood down' : 'Major incident declared');
        onOpenChange(false);
        router.refresh();
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'Could not update the incident');
      }
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isMajor ? 'Stand down major incident?' : 'Declare major incident?'}
          </DialogTitle>
          <DialogDescription>
            {isMajor
              ? 'The incident stays open with its current priority and urgency; it can auto-resolve again and stops counting as major.'
              : 'Raises urgency to High and priority to P1, opens a war room where your workspace allows it, and tells everyone watching, executives and stakeholders included. Major incidents never auto-resolve.'}
          </DialogDescription>
        </DialogHeader>
        {!isMajor && canTakeCommand && (
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={takeCommand}
              onChange={event => setTakeCommand(event.target.checked)}
            />
            Take the incident commander role
          </label>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={isMajor ? 'default' : 'destructive'}
            onClick={confirm}
            disabled={pending}
          >
            {pending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {isMajor ? 'Stand down' : 'Declare major incident'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
