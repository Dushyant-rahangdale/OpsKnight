'use client';

import { useActionState, useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { getUserFacingErrorMessage } from '@/lib/user-facing-error';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { AlertCircle, Loader2, Users } from 'lucide-react';
import { HeroCreateSheet, useCreateParamState } from '@/components/patterns/CreateSheet';

type FormState = {
  error?: string | null;
  success?: boolean;
};

type TeamCreateFormProps = {
  action: (prevState: FormState, formData: FormData) => Promise<FormState>;
  canCreate?: boolean;
  defaultOpen?: boolean;
};

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      size="sm"
      disabled={pending}
      className="h-9 px-4 text-xs font-semibold cursor-pointer"
    >
      {pending ? (
        <span className="flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Creating...
        </span>
      ) : (
        'Create Team'
      )}
    </Button>
  );
}

export default function TeamCreateForm({
  action,
  canCreate = true,
  defaultOpen = false,
}: TeamCreateFormProps) {
  const [open, onOpenChange] = useCreateParamState(defaultOpen);
  const formRef = useRef<HTMLFormElement | null>(null);
  const router = useRouter();

  const handleAction = async (prevState: FormState, formData: FormData) => {
    const res = await action(prevState, formData);
    if (res?.success) {
      notify.success('Team created successfully');
      formRef.current?.reset();
      onOpenChange(false);
      router.refresh();
    } else if (res?.error) {
      notify.error(getUserFacingErrorMessage(res.error));
    }
    return res;
  };

  const [state, formAction] = useActionState(handleAction, { error: null, success: false });

  if (!canCreate) {
    return null;
  }

  return (
    <HeroCreateSheet
      open={open}
      onOpenChange={onOpenChange}
      triggerLabel="New team"
      title="Create New Team"
      description="Configure basic details for your new team. Members and services can be attached after creation."
      icon={<Users className="h-5 w-5" />}
    >
      <form ref={formRef} action={formAction} className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
          <div className="space-y-1.5">
            <Label htmlFor="name" className="text-xs font-medium text-foreground">
              Team Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="name"
              name="name"
              required
              placeholder="e.g. Core Infrastructure"
              maxLength={200}
              className="h-10 sm:h-9 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="description" className="text-xs font-medium text-foreground">
              Mission / Description
            </Label>
            <Input
              id="description"
              name="description"
              placeholder="What does this team own and support?"
              maxLength={1000}
              className="h-10 sm:h-9 text-sm"
            />
          </div>

          <p className="text-2xs text-muted-foreground">
            Members, on-call schedules, and owned services can be linked after creating the team.
          </p>

          {state?.error && (
            <Alert variant="destructive" className="py-2 text-xs">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{getUserFacingErrorMessage(state.error)}</AlertDescription>
            </Alert>
          )}
        </div>

        <div className="sticky bottom-0 z-10 flex shrink-0 items-center justify-end gap-2 border-t border-border bg-card px-5 py-3.5 sm:px-6">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="h-9 px-4 text-xs font-medium cursor-pointer"
          >
            Cancel
          </Button>
          <SubmitButton />
        </div>
      </form>
    </HeroCreateSheet>
  );
}
