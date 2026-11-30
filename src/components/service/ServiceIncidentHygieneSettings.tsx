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

/** Presets, plus whatever an API client stored, so the select always shows the saved value. */
function optionsWith(presets: number[], saved: number | null): number[] {
  return saved === null || presets.includes(saved)
    ? presets
    : [...presets, saved].sort((a, b) => a - b);
}

interface Props {
  serviceId: string;
  autoResolveAfterMinutes: number | null;
  canManage: boolean;
}

export default function ServiceIncidentHygieneSettings({
  serviceId,
  autoResolveAfterMinutes,
  canManage,
}: Props) {
  const [saved, setSaved] = useState(autoResolveAfterMinutes);
  const [selected, setSelected] = useState(autoResolveAfterMinutes);
  const [isPending, startTransition] = useTransition();
  const dirty = selected !== saved;

  const save = () => {
    if (!dirty || !canManage || isPending) return;
    startTransition(async () => {
      const result = await updateServiceIncidentHygiene(serviceId, {
        autoResolveAfterMinutes: selected,
      });
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      setSaved(selected);
      notify.success(
        selected === null
          ? 'Auto-resolve turned off'
          : `Inactive incidents now auto-resolve after ${formatInactivityWindow(selected)}`
      );
    });
  };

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
                Close incidents nobody is working on, so the open list stays honest.
              </CardDescription>
            </div>
          </div>
          <Badge variant="outline" className="text-[10px] font-semibold w-fit px-2 py-0.5 shrink-0">
            {saved === null
              ? 'Auto-resolve: Off'
              : `Auto-resolve: ${formatInactivityWindow(saved)}`}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <label htmlFor="auto-resolve-after" className="text-xs font-semibold">
              Auto-resolve after inactivity
            </label>
            <p className="text-[11px] text-muted-foreground leading-snug max-w-prose">
              Resolves open or acknowledged incidents with no new alert, note, status change or
              timeline activity for this long. Snoozed, suppressed and maintenance-held incidents
              and incidents with a running runbook are never touched. The resolve time counts toward
              the SLA.
            </p>
          </div>
          <Select
            value={selected === null ? OFF : String(selected)}
            onValueChange={value => setSelected(value === OFF ? null : Number(value))}
            disabled={!canManage || isPending}
          >
            <SelectTrigger id="auto-resolve-after" className="h-11 w-full sm:w-40 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={OFF}>Off</SelectItem>
              {optionsWith(AUTO_RESOLVE_PRESETS, saved).map(minutes => (
                <SelectItem key={minutes} value={String(minutes)}>
                  {formatInactivityWindow(minutes)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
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
