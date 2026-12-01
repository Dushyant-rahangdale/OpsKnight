'use client';

import { useState, useTransition } from 'react';
import { Timer, Loader2 } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/shadcn/card';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { updateServiceIncidentHygiene } from '@/app/(app)/services/actions';
import { formatInactivityWindow } from '@/lib/incidents/service-hygiene';
import { notify } from '@/lib/toast';

const OFF = 'off';
const AUTO_RESOLVE_PRESETS = [30, 60, 120, 240, 480, 720, 1440, 2880, 4320, 10_080];
const UPDATE_REMINDER_PRESETS = [10, 15, 30, 45, 60, 90, 120, 240];
const AUTO_REOPEN_PRESETS = [5, 10, 15, 30, 60, 120, 240, 1440];

/** Presets, plus whatever an API client stored, so the select always shows the saved value. */
function optionsWith(presets: number[], saved: number | null): number[] {
  return saved === null || presets.includes(saved)
    ? presets
    : [...presets, saved].sort((a, b) => a - b);
}

type Hygiene = {
  autoResolveAfterMinutes: number | null;
  updateReminderMinutes: number | null;
  autoReopenWindowMinutes: number | null;
};

interface Props extends Hygiene {
  serviceId: string;
  canManage: boolean;
}

function WindowSetting({
  id,
  label,
  help,
  presets,
  saved,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  help: string;
  presets: number[];
  saved: number | null;
  value: number | null;
  disabled: boolean;
  onChange: (value: number | null) => void;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-0.5">
        <label htmlFor={id} className="text-xs font-semibold">
          {label}
        </label>
        <p className="text-[11px] text-muted-foreground leading-snug max-w-prose">{help}</p>
      </div>
      <Select
        value={value === null ? OFF : String(value)}
        onValueChange={next => onChange(next === OFF ? null : Number(next))}
        disabled={disabled}
      >
        <SelectTrigger id={id} className="h-11 w-full sm:w-40 text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={OFF}>Off</SelectItem>
          {optionsWith(presets, saved).map(minutes => (
            <SelectItem key={minutes} value={String(minutes)}>
              {formatInactivityWindow(minutes)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export default function ServiceIncidentHygieneSettings({
  serviceId,
  autoResolveAfterMinutes,
  updateReminderMinutes,
  autoReopenWindowMinutes,
  canManage,
}: Props) {
  const [saved, setSaved] = useState<Hygiene>({
    autoResolveAfterMinutes,
    updateReminderMinutes,
    autoReopenWindowMinutes,
  });
  const [selected, setSelected] = useState<Hygiene>(saved);
  const [isPending, startTransition] = useTransition();
  const dirty =
    selected.autoResolveAfterMinutes !== saved.autoResolveAfterMinutes ||
    selected.updateReminderMinutes !== saved.updateReminderMinutes ||
    selected.autoReopenWindowMinutes !== saved.autoReopenWindowMinutes;

  const save = () => {
    if (!dirty || !canManage || isPending) return;
    startTransition(async () => {
      try {
        const result = await updateServiceIncidentHygiene(serviceId, selected);
        if (!result.ok) {
          notify.error(result.error);
          return;
        }
        setSaved(selected);
        notify.success('Incident hygiene settings saved');
      } catch (error) {
        notify.error(
          error instanceof Error ? error.message : 'Failed to save incident hygiene settings'
        );
      }
    });
  };

  const summary = (name: string, minutes: number | null) =>
    `${name}: ${minutes === null ? 'Off' : formatInactivityWindow(minutes)}`;

  return (
    <Card className="rounded-xl border border-border/80 bg-card/90 shadow-2xs">
      <CardHeader className="px-3.5 py-2.5 border-b border-border/60 bg-muted/20">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary shrink-0 border border-primary/20">
              <Timer className="h-3.5 w-3.5" />
            </div>
            <div>
              <CardTitle className="text-xs sm:text-sm font-bold">Incident Hygiene</CardTitle>
              <CardDescription className="text-[11px] leading-tight">
                Keep open incidents honest: close abandoned ones, nudge owners of quiet big ones.
              </CardDescription>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Badge
              variant="outline"
              className="text-[10px] font-semibold w-fit px-2 py-0.5 shrink-0"
            >
              {summary('Auto-resolve', saved.autoResolveAfterMinutes)}
            </Badge>
            <Badge
              variant="outline"
              className="text-[10px] font-semibold w-fit px-2 py-0.5 shrink-0"
            >
              {summary('Update reminder', saved.updateReminderMinutes)}
            </Badge>
            <Badge
              variant="outline"
              className="text-[10px] font-semibold w-fit px-2 py-0.5 shrink-0"
            >
              {summary('Auto-reopen', saved.autoReopenWindowMinutes)}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-3.5 sm:p-4 space-y-4">
        <WindowSetting
          id="auto-resolve-after"
          label="Auto-resolve after inactivity"
          help="Resolves open or acknowledged incidents with no new alert, note, status change or timeline activity for this long. Major, snoozed, suppressed and maintenance-held incidents and incidents with a running runbook are never touched. The resolve time counts toward the SLA."
          presets={AUTO_RESOLVE_PRESETS}
          saved={saved.autoResolveAfterMinutes}
          value={selected.autoResolveAfterMinutes}
          disabled={!canManage || isPending}
          onChange={value =>
            setSelected(current => ({ ...current, autoResolveAfterMinutes: value }))
          }
        />
        <WindowSetting
          id="update-reminder-after"
          label="Remind to post an update"
          help="When an open or acknowledged P1 or P2 or major incident has had no status page post or note for this long, the incident commander (or the assignee when there is none) gets an in-app reminder and the war room gets a message. Once per window."
          presets={UPDATE_REMINDER_PRESETS}
          saved={saved.updateReminderMinutes}
          value={selected.updateReminderMinutes}
          disabled={!canManage || isPending}
          onChange={value => setSelected(current => ({ ...current, updateReminderMinutes: value }))}
        />
        <WindowSetting
          id="auto-reopen-window"
          label="Reopen on a repeat alert"
          help="When the same alert fires again within this long of its incident being resolved, reopen that incident and page its responders again instead of opening a new one. Off: a new incident opens and is linked as a recurrence of the old one (within 24 h). Never applies to maintenance-held, suppressed or flapping alerts."
          presets={AUTO_REOPEN_PRESETS}
          saved={saved.autoReopenWindowMinutes}
          value={selected.autoReopenWindowMinutes}
          disabled={!canManage || isPending}
          onChange={value =>
            setSelected(current => ({ ...current, autoReopenWindowMinutes: value }))
          }
        />
        {dirty && (
          <div className="flex justify-end">
            <Button size="sm" className="min-h-11" onClick={save} disabled={isPending}>
              {isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
