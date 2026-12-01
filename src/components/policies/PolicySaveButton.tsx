'use client';

import { useFormStatus } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';

/** Disabled while the form action runs, so a double click saves once. */
export default function PolicySaveButton() {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      size="sm"
      className="text-xs font-medium shadow-2xs"
      disabled={pending}
      aria-busy={pending}
    >
      {pending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
      {pending ? 'Saving…' : 'Save Policy Changes'}
    </Button>
  );
}
