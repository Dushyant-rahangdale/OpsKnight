'use client';

import { useActionState, useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import TimeZoneSelect from './TimeZoneSelect';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { AlertCircle, Calendar, Loader2, Plus } from 'lucide-react';
import type { ScheduleActionState } from '@/lib/schedule-action-errors';
import { HeroCreateSheet, useCreateParamState } from '@/components/patterns/CreateSheet';

type ScheduleCreateFormProps = {
  action: (prevState: ScheduleActionState, formData: FormData) => Promise<ScheduleActionState>;
  canCreate: boolean;
  defaultOpen?: boolean;
};

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} className="gap-2 font-medium shadow-2xs">
      {pending ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Creating schedule...
        </>
      ) : (
        <>
          <Plus className="h-4 w-4" />
          Create Schedule
        </>
      )}
    </Button>
  );
}

export default function ScheduleCreateForm({
  action,
  canCreate,
  defaultOpen = false,
}: ScheduleCreateFormProps) {
  const [open, onOpenChange] = useCreateParamState(defaultOpen);
  const formRef = useRef<HTMLFormElement | null>(null);
  const router = useRouter();

  const handleAction = async (prevState: ScheduleActionState, formData: FormData) => {
    const res = await action(prevState, formData);
    if (res?.success) {
      notify.success('Schedule created successfully');
      formRef.current?.reset();
      onOpenChange(false);
      router.refresh();
    } else if (res?.error) {
      notify.error(res.error);
    }
    return res;
  };

  const [state, formAction] = useActionState<ScheduleActionState, FormData>(handleAction, {
    error: undefined,
    success: false,
  });

  if (!canCreate) {
    return null;
  }

  return (
    <HeroCreateSheet
      open={open}
      onOpenChange={onOpenChange}
      triggerLabel="New schedule"
      title="Create New Schedule"
      description="Define rotation name and base timezone. Layers and participants can be added after creation."
      icon={<Calendar className="h-5 w-5" />}
    >
      <form ref={formRef} action={formAction} className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <div className="space-y-1.5">
            <Label htmlFor="name" className="text-xs font-medium text-foreground">
              Schedule Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="name"
              name="name"
              placeholder="e.g. Primary SRE Rotation"
              required
              maxLength={200}
              className="text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="timeZone" className="text-xs font-medium text-foreground">
              Base Time Zone <span className="text-destructive">*</span>
            </Label>
            <TimeZoneSelect name="timeZone" defaultValue="UTC" />
          </div>

          {state?.error && (
            <Alert variant="destructive" className="py-2 text-xs">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-border bg-muted/30 px-6 py-4">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <SubmitButton />
        </div>
      </form>
    </HeroCreateSheet>
  );
}
