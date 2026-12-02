'use client';

import { useState, useTransition } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/shadcn/card';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Switch } from '@/components/ui/shadcn/switch';
import { Loader2, TimerReset } from 'lucide-react';
import { updateServiceAckTimeout } from '@/app/(app)/services/actions';
import { notify } from '@/lib/toast';

interface ServiceAckTimeoutSettingsProps {
  serviceId: string;
  ackTimeoutMinutes: number | null;
  canManage: boolean;
}

const DEFAULT_MINUTES = 30;

export default function ServiceAckTimeoutSettings({
  serviceId,
  ackTimeoutMinutes,
  canManage,
}: ServiceAckTimeoutSettingsProps) {
  const [saved, setSaved] = useState<number | null>(ackTimeoutMinutes);
  const [enabled, setEnabled] = useState(ackTimeoutMinutes !== null);
  const [minutes, setMinutes] = useState(String(ackTimeoutMinutes ?? DEFAULT_MINUTES));
  const [isPending, startTransition] = useTransition();

  const parsed = Number(minutes);
  const valid = !enabled || (Number.isInteger(parsed) && parsed >= 1 && parsed <= 1440);
  const next = enabled ? parsed : null;
  const isDirty = next !== saved;

  const handleSave = () => {
    if (!canManage || !valid || !isDirty || isPending) return;
    startTransition(async () => {
      try {
        const result = await updateServiceAckTimeout(serviceId, next);
        if (!result.ok) {
          notify.error(result.error);
          return;
        }
        setSaved(result.ackTimeoutMinutes);
        notify.success(
          result.ackTimeoutMinutes === null
            ? 'Acknowledgement timeout turned off'
            : `Acknowledgement timeout set to ${result.ackTimeoutMinutes} minutes`
        );
      } catch (error) {
        notify.error(
          error instanceof Error ? error.message : 'Failed to update acknowledgement timeout'
        );
      }
    });
  };

  return (
    <Card className="rounded-xl border border-border/80 bg-card/90 shadow-2xs">
      <CardHeader className="px-3.5 py-2.5 border-b border-border/60 bg-muted/20">
        <div className="flex items-center gap-2.5">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary shrink-0 border border-primary/20">
            <TimerReset className="h-3.5 w-3.5" />
          </div>
          <div>
            <CardTitle className="text-xs sm:text-sm font-bold">Acknowledgement Timeout</CardTitle>
            <CardDescription className="text-[11px] leading-tight">
              Reopen an acknowledged incident and resume escalation when nobody adds a note in time.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-3.5 space-y-3">
        <div className="flex items-center gap-2">
          <Switch
            id={`ack-timeout-enabled-${serviceId}`}
            checked={enabled}
            onCheckedChange={setEnabled}
            disabled={!canManage || isPending}
          />
          <Label htmlFor={`ack-timeout-enabled-${serviceId}`} className="text-xs">
            {enabled ? 'On' : 'Off'}
          </Label>
        </div>
        {enabled && (
          <div className="space-y-1">
            <Label htmlFor={`ack-timeout-minutes-${serviceId}`} className="text-xs font-semibold">
              Minutes without activity
            </Label>
            <Input
              id={`ack-timeout-minutes-${serviceId}`}
              type="number"
              inputMode="numeric"
              min={1}
              max={1440}
              step={1}
              value={minutes}
              onChange={event => setMinutes(event.target.value)}
              disabled={!canManage || isPending}
              aria-invalid={!valid}
              aria-describedby={`ack-timeout-help-${serviceId}`}
              className="h-8 w-28 text-xs"
            />
            {valid ? (
              <p id={`ack-timeout-help-${serviceId}`} className="text-[11px] text-muted-foreground">
                1 to 1440. The clock restarts on every acknowledgement and every note.
              </p>
            ) : (
              <p
                id={`ack-timeout-help-${serviceId}`}
                role="alert"
                className="text-[11px] text-destructive"
              >
                Enter a whole number of minutes from 1 to 1440.
              </p>
            )}
          </div>
        )}
        {canManage && (
          <div className="flex justify-end">
            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={handleSave}
              disabled={!valid || !isDirty || isPending}
            >
              {isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
