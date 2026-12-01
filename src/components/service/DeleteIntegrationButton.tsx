'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/shadcn/alert-dialog';
import { Trash2 } from 'lucide-react';
import { notify } from '@/lib/toast';
import { InlineNotice } from '@/components/ui/InlineNotice';

type DeleteIntegrationButtonProps = {
  action: (formData: FormData) => Promise<{ error?: string } | void>;
  integrationName: string;
  variant?: 'default' | 'icon';
};

export default function DeleteIntegrationButton({
  action,
  integrationName,
  variant = 'default',
}: DeleteIntegrationButtonProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  const handleConfirm = async () => {
    if (pending) return;
    setPending(true);
    try {
      const result = await action(new FormData());
      if (result?.error) {
        notify.error(result.error);
        return;
      }
      setOpen(false);
    } catch (error) {
      notify.error(error);
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        {variant === 'icon' ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${integrationName}`}
            className="h-10 w-10 text-muted-foreground hover:bg-destructive/10 hover:text-destructive sm:h-8 sm:w-8"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Delete ${integrationName}`}
            className="min-h-10 text-destructive hover:bg-destructive/10 hover:text-destructive sm:min-h-0"
          >
            <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
            Delete
          </Button>
        )}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete integration</AlertDialogTitle>
          <AlertDialogDescription>
            Delete <span className="font-medium text-foreground">{integrationName}</span>? This
            can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <InlineNotice tone="warning" title="Remove the webhook at the provider too">
          This only removes the integration from OpsKnight. Delete the webhook in the sending tool
          (for example GitHub or Datadog) to stop it sending events.
        </InlineNotice>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={e => {
              e.preventDefault();
              void handleConfirm();
            }}
            disabled={pending}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {pending ? 'Deleting…' : 'Delete integration'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
