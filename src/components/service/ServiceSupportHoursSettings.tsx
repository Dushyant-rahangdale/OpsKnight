'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Badge } from '@/components/ui/shadcn/badge';
import { saveSupportHoursPolicyAction } from '@/app/(app)/settings/incident-sla/actions';
import { notify } from '@/lib/toast';
import { CalendarClock, Plus, Trash2, Loader2 } from 'lucide-react';
import { Label } from '@/components/ui/shadcn/label';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import ChoiceCards from '@/components/ui/ChoiceCards';
import { NativeSelect } from '@/components/automation/authoring/primitives';

type SupportMode = 'INHERIT' | 'ALWAYS' | 'SCHEDULED';

type SupportWindow = {
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
};

type SupportException = {
  localDate: string;
  available: boolean;
  startMinute: number | null;
  endMinute: number | null;
  label: string | null;
};

interface ServiceSupportHoursSettingsProps {
  serviceId: string;
  policy: {
    version: number;
    timezone: string;
    mode: SupportMode;
    windows: SupportWindow[];
    exceptions: SupportException[];
  } | null;
  canManage: boolean;
}

const MODE_CHOICES = [
  {
    value: 'INHERIT' as const,
    title: 'Inherit workspace',
    body: 'Use the workspace support calendar and holidays.',
  },
  {
    value: 'ALWAYS' as const,
    title: '24×7 coverage',
    body: 'Staffed around the clock, every day.',
  },
  {
    value: 'SCHEDULED' as const,
    title: 'Custom schedule',
    body: 'Set hours per weekday, plus date exceptions.',
  },
];

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const asTime = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

const asMinute = (time: string) => {
  const [hour, minute] = time.split(':').map(Number);
  return (hour || 0) * 60 + (minute || 0);
};

export default function ServiceSupportHoursSettings({
  serviceId,
  policy,
  canManage,
}: ServiceSupportHoursSettingsProps) {
  const [version, setVersion] = useState(policy?.version ?? 0);
  const [mode, setMode] = useState<SupportMode>(policy?.mode ?? 'INHERIT');
  const [timezone, setTimezone] = useState(policy?.timezone ?? 'UTC');
  const [windows, setWindows] = useState<SupportWindow[]>(policy?.windows ?? []);
  const [exceptions, setExceptions] = useState<SupportException[]>(policy?.exceptions ?? []);
  const [pending, startTransition] = useTransition();

  const handleSave = () => {
    startTransition(async () => {
      try {
        const result = await saveSupportHoursPolicyAction({
          scopeKey: `service:${serviceId}`,
          expectedVersion: version,
          timezone,
          mode,
          windows,
          exceptions: exceptions.map(item => ({
            localDate: item.localDate,
            available: item.available,
            startMinute: item.available ? (item.startMinute ?? 540) : null,
            endMinute: item.available ? (item.endMinute ?? 1080) : null,
            label: item.label,
          })),
        });

        if (!result.ok) {
          notify.error(result.message);
          return;
        }

        setVersion(result.version);
        notify.success('Service support hours saved successfully.');
      } catch {
        notify.error('Unable to save service support hours.');
      }
    });
  };

  const addPresetBusinessHours = () => {
    // Mon-Fri 9:00 - 17:00 (540 - 1020)
    const newWindows: SupportWindow[] = [];
    for (let day = 1; day <= 5; day++) {
      newWindows.push({ dayOfWeek: day, startMinute: 540, endMinute: 1020 });
    }
    setWindows(newWindows);
  };

  const disabled = !canManage || pending;
  const updateException = (index: number, patch: Partial<SupportException>) =>
    setExceptions(current =>
      current.map((item, candidate) => (candidate === index ? { ...item, ...patch } : item))
    );
  const updateWindow = (index: number, patch: Partial<SupportWindow>) =>
    setWindows(current =>
      current.map((item, candidate) => (candidate === index ? { ...item, ...patch } : item))
    );

  return (
    <SettingsSection
      title="Support hours"
      icon={<CalendarClock className="h-4 w-4" />}
      description="When responders are expected to be on hand. Support hours never pause SLA clocks."
      action={
        <>
          <Badge variant="secondary" size="sm">
            {mode === 'ALWAYS'
              ? '24×7 coverage'
              : mode === 'SCHEDULED'
                ? 'Scheduled hours'
                : 'Workspace hours'}
          </Badge>
          <Badge variant="outline" size="sm" className="font-mono">
            v{version}
          </Badge>
        </>
      }
      contentClassName="space-y-6 py-4 md:py-5"
      footer={
        canManage ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              Routing and escalations use the new hours as soon as you save.
            </p>
            <Button type="button" disabled={pending} onClick={handleSave}>
              {pending && <Loader2 aria-hidden="true" className="mr-1.5 h-4 w-4 animate-spin" />}
              {pending ? 'Saving…' : 'Save support hours'}
            </Button>
          </div>
        ) : undefined
      }
    >
      <ChoiceCards
        name={`support-mode-${serviceId}`}
        legend="Coverage"
        choices={MODE_CHOICES}
        value={mode}
        onChange={setMode}
        disabled={disabled}
      />

      <div className="space-y-2">
        <Label htmlFor="support-timezone">Timezone</Label>
        <Input
          id="support-timezone"
          value={timezone}
          disabled={disabled}
          onChange={e => setTimezone(e.target.value)}
          placeholder="e.g. America/New_York, UTC, Asia/Kolkata"
          className="font-mono sm:max-w-sm"
        />
      </div>

      {mode === 'SCHEDULED' && (
        <div className="space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h3 className="text-sm font-medium text-foreground">Weekly hours</h3>
                <p className="text-xs text-muted-foreground">
                  When responders are on hand, in {timezone || 'UTC'}.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={addPresetBusinessHours}
                className="h-10 sm:h-8"
              >
                Use Mon–Fri 9–5
              </Button>
            </div>

            <ul className="divide-y divide-border rounded-md border border-border">
              {DAYS.map((day, dayOfWeek) => {
                const dayWindows = windows.filter(window => window.dayOfWeek === dayOfWeek);
                const isStaffed = dayWindows.length > 0;

                return (
                  <li key={day} className="space-y-2 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-foreground">{day}</span>
                        <Badge variant={isStaffed ? 'success' : 'secondary'} size="xs">
                          {isStaffed
                            ? `${dayWindows.length} ${dayWindows.length === 1 ? 'window' : 'windows'}`
                            : 'Not staffed'}
                        </Badge>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={`Add window for ${day}`}
                        onClick={() =>
                          setWindows(current => [
                            ...current,
                            { dayOfWeek, startMinute: 540, endMinute: 1020 },
                          ])
                        }
                        className="h-10 sm:h-8"
                      >
                        <Plus aria-hidden="true" className="mr-1 h-4 w-4" />
                        Add window
                      </Button>
                    </div>

                    {dayWindows.map(window => {
                      const absoluteIndex = windows.indexOf(window);
                      return (
                        <div
                          key={`${dayOfWeek}-${absoluteIndex}`}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <Input
                            type="time"
                            aria-label={`${day} start`}
                            disabled={disabled}
                            value={asTime(window.startMinute)}
                            onChange={event =>
                              updateWindow(absoluteIndex, {
                                startMinute: asMinute(event.target.value),
                              })
                            }
                            className="w-32 font-mono"
                          />
                          <span aria-hidden="true" className="text-muted-foreground">
                            –
                          </span>
                          <Input
                            type="time"
                            aria-label={`${day} end`}
                            disabled={disabled || window.endMinute === 1440}
                            value={window.endMinute === 1440 ? '' : asTime(window.endMinute)}
                            onChange={event =>
                              updateWindow(absoluteIndex, {
                                endMinute: asMinute(event.target.value),
                              })
                            }
                            className="w-32 font-mono"
                          />
                          <label className="flex min-h-10 cursor-pointer select-none items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground sm:min-h-0">
                            <input
                              type="checkbox"
                              disabled={disabled}
                              checked={window.endMinute === 1440}
                              onChange={event =>
                                updateWindow(absoluteIndex, {
                                  endMinute: event.target.checked ? 1440 : 1020,
                                })
                              }
                              className="h-4 w-4 rounded border-border text-primary focus-visible:ring-2 focus-visible:ring-ring"
                            />
                            Until midnight
                          </label>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={disabled}
                            aria-label={`Remove ${day} window`}
                            onClick={() =>
                              setWindows(current =>
                                current.filter((_, index) => index !== absoluteIndex)
                              )
                            }
                            className="ml-auto h-10 w-10 p-0 text-destructive hover:bg-destructive/10 sm:h-8 sm:w-8"
                          >
                            <Trash2 aria-hidden="true" className="h-4 w-4" />
                          </Button>
                        </div>
                      );
                    })}
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h3 className="text-sm font-medium text-foreground">Date exceptions</h3>
                <p className="text-xs text-muted-foreground">
                  Holidays or special coverage that replace the weekly hours on a date.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() =>
                  setExceptions(current => [
                    ...current,
                    {
                      localDate: new Date().toISOString().slice(0, 10),
                      available: false,
                      startMinute: null,
                      endMinute: null,
                      label: null,
                    },
                  ])
                }
                className="h-10 sm:h-8"
              >
                <Plus aria-hidden="true" className="mr-1 h-4 w-4" />
                Add exception
              </Button>
            </div>

            {exceptions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No exceptions. The weekly hours apply every day.
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {exceptions.map((exception, index) => (
                  <li key={`${exception.localDate}-${index}`} className="space-y-2 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        type="date"
                        aria-label={`Exception ${index + 1} date`}
                        disabled={disabled}
                        value={exception.localDate}
                        onChange={event =>
                          updateException(index, { localDate: event.target.value })
                        }
                        className="w-40 font-mono"
                      />

                      <NativeSelect
                        aria-label={`Exception ${index + 1} availability`}
                        disabled={disabled}
                        value={exception.available ? 'AVAILABLE' : 'UNAVAILABLE'}
                        onChange={e => {
                          const isAvail = e.target.value === 'AVAILABLE';
                          setExceptions(current =>
                            current.map((item, candidate) =>
                              candidate === index
                                ? {
                                    ...item,
                                    available: isAvail,
                                    startMinute: isAvail ? (item.startMinute ?? 540) : null,
                                    endMinute: isAvail ? (item.endMinute ?? 1020) : null,
                                  }
                                : item
                            )
                          );
                        }}
                        wrapperClassName="w-auto"
                      >
                        <option value="UNAVAILABLE">Unavailable (holiday)</option>
                        <option value="AVAILABLE">Special coverage</option>
                      </NativeSelect>

                      {exception.available && (
                        <>
                          <Input
                            type="time"
                            aria-label={`Exception ${index + 1} start`}
                            disabled={disabled}
                            value={
                              exception.startMinute === null ? '' : asTime(exception.startMinute)
                            }
                            onChange={event =>
                              updateException(index, {
                                startMinute: asMinute(event.target.value),
                              })
                            }
                            className="w-32 font-mono"
                          />
                          <span aria-hidden="true" className="text-muted-foreground">
                            –
                          </span>
                          <Input
                            type="time"
                            aria-label={`Exception ${index + 1} end`}
                            disabled={disabled || exception.endMinute === 1440}
                            value={
                              exception.endMinute === null || exception.endMinute === 1440
                                ? ''
                                : asTime(exception.endMinute)
                            }
                            onChange={event =>
                              updateException(index, { endMinute: asMinute(event.target.value) })
                            }
                            className="w-32 font-mono"
                          />
                        </>
                      )}

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        aria-label={`Remove exception ${index + 1}`}
                        onClick={() =>
                          setExceptions(current =>
                            current.filter((_, candidate) => candidate !== index)
                          )
                        }
                        className="ml-auto h-10 w-10 p-0 text-destructive hover:bg-destructive/10 sm:h-8 sm:w-8"
                      >
                        <Trash2 aria-hidden="true" className="h-4 w-4" />
                      </Button>
                    </div>

                    <Input
                      aria-label={`Exception ${index + 1} label`}
                      placeholder="Label, e.g. Public holiday (optional)"
                      disabled={disabled}
                      value={exception.label ?? ''}
                      onChange={event =>
                        updateException(index, { label: event.target.value || null })
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </SettingsSection>
  );
}
