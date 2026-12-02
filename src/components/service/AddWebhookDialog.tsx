'use client';

import { useState, useTransition } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/shadcn/dialog';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { Plus, Webhook, Loader2 } from 'lucide-react';
import { createWebhookIntegrationInline } from '@/app/(app)/services/[id]/webhooks/actions';
import { notify } from '@/lib/toast';
import { NativeSelect } from '@/components/automation/authoring/primitives';

interface AddWebhookDialogProps {
  serviceId: string;
}

const WEBHOOK_TYPES = [
  { value: 'GENERIC', label: 'Generic webhook (custom HTTP endpoint)' },
  { value: 'SLACK', label: 'Slack incoming webhook' },
  { value: 'TEAMS', label: 'Microsoft Teams webhook / connector' },
  { value: 'GOOGLE_CHAT', label: 'Google Chat webhook' },
  { value: 'DISCORD', label: 'Discord webhook' },
  { value: 'TELEGRAM', label: 'Telegram bot' },
];

const DUPLICATE_NAME_ERROR =
  'A webhook integration with this name already exists. Choose a unique name.';
const INVALID_URL_ERROR =
  'The webhook URL must use HTTPS (unless an admin allows http in System Settings) and must not point to a private or internal network address.';

export default function AddWebhookDialog({ serviceId }: AddWebhookDialogProps) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);

    startTransition(async () => {
      try {
        const { error: formError } = await createWebhookIntegrationInline(serviceId, formData);
        if (formError) {
          setError(formError === 'duplicate-webhook' ? DUPLICATE_NAME_ERROR : INVALID_URL_ERROR);
          return;
        }
        notify.success('Webhook integration added successfully');
        setOpen(false);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to create webhook integration');
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="h-10 shrink-0 sm:h-8">
          <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          Add webhook
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary shrink-0">
              <Webhook className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <DialogTitle className="text-base font-semibold text-foreground">
                Add outbound webhook
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-sm text-muted-foreground">
                Send incident updates to an HTTP endpoint or chat tool.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {error && (
          <InlineNotice tone="error" className="p-3">
            {error}
          </InlineNotice>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          <div className="space-y-1.5">
            <Label htmlFor="webhook-name" className="text-sm font-medium">
              Integration name{' '}
              <span className="text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <Input
              id="webhook-name"
              name="name"
              required
              disabled={isPending}
              placeholder="e.g. Incident Broadcast Slack Channel"
              className="h-10 text-sm sm:h-9"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="webhook-type" className="text-sm font-medium">
              Webhook platform type{' '}
              <span className="text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <NativeSelect
              id="webhook-type"
              name="type"
              required
              disabled={isPending}
              defaultValue="GENERIC"
              aria-describedby="webhook-type-help"
            >
              {WEBHOOK_TYPES.map(t => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </NativeSelect>
            <p id="webhook-type-help" className="text-xs text-muted-foreground">
              Shapes the payload and headers for the destination.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="webhook-url" className="text-sm font-medium">
              Webhook URL{' '}
              <span className="text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <Input
              id="webhook-url"
              name="url"
              type="url"
              required
              disabled={isPending}
              placeholder="https://hooks.slack.com/services/... or https://api.corp.internal/..."
              className="h-10 font-mono text-xs sm:h-9"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="webhook-secret" className="text-sm font-medium">
                Secret (optional)
              </Label>
              <Input
                id="webhook-secret"
                name="secret"
                type="password"
                disabled={isPending}
                placeholder="HMAC verification secret"
                className="h-10 text-sm sm:h-9"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="webhook-channel" className="text-sm font-medium">
                Channel / room (optional)
              </Label>
              <Input
                id="webhook-channel"
                name="channel"
                disabled={isPending}
                placeholder="e.g. #ops-incidents"
                className="h-10 text-sm sm:h-9"
              />
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => setOpen(false)}
              className="h-10 sm:h-9"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending} className="h-10 sm:h-9">
              {isPending && (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              )}
              Create webhook
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
