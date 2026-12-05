'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { TimerReset } from 'lucide-react';
import { SettingsRow, settingsRowDescribedBy } from '@/components/settings/layout/SettingsRow';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Switch } from '@/components/ui/shadcn/switch';
import { updateServiceAckTimeout } from '@/app/(app)/services/actions';
import { notify } from '@/lib/toast';

interface ServiceAckTimeoutSettingsProps {
  serviceId: string;
  ackTimeoutMinutes: number | null;
  canManage: boolean;
  /** "Suggest targets from history"; the page passes it only while AI helpers are on. */
  suggest?: ReactNode;
}

const DEFAULT_MINUTES = 30;

export default function ServiceAckTimeoutSettings({
  serviceId,
  ackTimeoutMinutes,
  canManage,
  suggest,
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

  const switchId = `ack-timeout-enabled-${serviceId}`;
  const minutesId = `ack-timeout-minutes-${serviceId}`;
  return (
    <SettingsSection
      title="Acknowledgement timeout"
      icon={<TimerReset className="h-4 w-4" />}
      description="Reopen an acknowledged incident and resume escalation when nobody adds a note in time."
      action={
        <Badge variant={saved === null ? 'secondary' : 'info'} size="sm">
          {saved === null ? 'Off' : `On · ${saved} min`}
        </Badge>
      }
      footer={
        canManage ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-xs text-muted-foreground">
              {isDirty ? 'You have unsaved changes.' : 'Applies to acknowledged incidents.'}
            </p>
            <Button
              size="sm"
              onClick={handleSave}
              loading={isPending}
              disabled={!valid || !isDirty || isPending}
            >
              Save
            </Button>
          </div>
        ) : undefined
      }
    >
      <SettingsRow
        label="Reopen when there is no activity"
        description="The clock restarts on every acknowledgement and every note."
        htmlFor={switchId}
      >
        <Switch
          id={switchId}
          checked={enabled}
          onCheckedChange={setEnabled}
          disabled={!canManage || isPending}
          aria-describedby={`${switchId}-description`}
        />
      </SettingsRow>
      {enabled && (
        <SettingsRow
          label="Minutes without activity"
          description="1 to 1440."
          htmlFor={minutesId}
          error={valid ? undefined : 'Enter a whole number of minutes from 1 to 1440.'}
        >
          <Input
            id={minutesId}
            type="number"
            inputMode="numeric"
            min={1}
            max={1440}
            step={1}
            value={minutes}
            onChange={event => setMinutes(event.target.value)}
            disabled={!canManage || isPending}
            aria-invalid={!valid}
            aria-describedby={settingsRowDescribedBy(minutesId, {
              description: true,
              error: !valid,
            })}
            className="w-32 tabular-nums"
          />
        </SettingsRow>
      )}
      {suggest && <div className="py-4">{suggest}</div>}
    </SettingsSection>
  );
}
