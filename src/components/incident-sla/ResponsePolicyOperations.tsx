'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import {
  previewResponsePolicyAction,
  saveSlaSchedulerModeAction,
  saveSupportHoursPolicyAction,
} from '@/app/(app)/settings/incident-sla/actions';
import { notify } from '@/lib/toast';
import { Badge } from '@/components/ui/shadcn/badge';
import { Label } from '@/components/ui/shadcn/label';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Loader2, Plus, Trash2 } from 'lucide-react';

type Item = { id: string; name: string; serviceId?: string };
type Preview = {
  priority: { value: string | null; source: string; scope: string | null };
  urgency: { value: string; source: string; scope: string | null };
  sla: { ackTargetMs: number; resolveTargetMs: number; source: string };
  supportHours: { state: string };
  engagement: { reason: string };
};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const asTime = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const asMinute = (time: string) => {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
};

export default function ResponsePolicyOperations({
  services,
  integrations,
  supportVersion,
  supportTimezone,
  supportMode,
  supportWindows,
  supportExceptions,
  schedulerMode,
  schedulerIndexReady,
  schedulerMissingHints = 0,
  schedulerDue = 0,
  schedulerShadowCleanChecks = 0,
  schedulerShadowMismatches = 0,
  supportScopeKey = 'workspace',
  showOperations = true,
}: {
  services: Item[];
  integrations: Item[];
  supportVersion: number;
  supportTimezone: string;
  supportMode: 'INHERIT' | 'ALWAYS' | 'SCHEDULED';
  supportWindows: Array<{ dayOfWeek: number; startMinute: number; endMinute: number }>;
  supportExceptions: Array<{
    localDate: string;
    available: boolean;
    startMinute: number | null;
    endMinute: number | null;
    label: string | null;
  }>;
  schedulerMode: 'LEGACY' | 'SHADOW' | 'INDEXED';
  schedulerIndexReady: boolean;
  schedulerMissingHints?: number;
  schedulerDue?: number;
  schedulerShadowCleanChecks?: number;
  schedulerShadowMismatches?: number;
  supportScopeKey?: string;
  showOperations?: boolean;
}) {
  const [serviceId, setServiceId] = useState(services[0]?.id ?? '');
  const [integrationId, setIntegrationId] = useState('none');
  const [severity, setSeverity] = useState('critical');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [timezone, setTimezone] = useState(supportTimezone);
  const [hoursMode, setHoursMode] = useState(supportMode);
  const [windows, setWindows] = useState(supportWindows);
  const [exceptions, setExceptions] = useState(supportExceptions);
  const [version, setVersion] = useState(supportVersion);
  const [pending, startTransition] = useTransition();
  const [selectedSchedulerMode, setSelectedSchedulerMode] = useState(schedulerMode);
  const eligible = integrations.filter(item => item.serviceId === serviceId);
  const runPreview = () =>
    startTransition(async () => {
      const result = await previewResponsePolicyAction({
        serviceId,
        integrationId: integrationId === 'none' ? null : integrationId,
        severity,
      });
      if (!result.ok) {
        notify.error(result.message);
        return;
      }
      setPreview(result.value as Preview);
    });
  const saveHours = () =>
    startTransition(async () => {
      const result = await saveSupportHoursPolicyAction({
        scopeKey: supportScopeKey,
        expectedVersion: version,
        timezone,
        inheritWorkspace: hoursMode === 'INHERIT',
        mode: hoursMode,
        windows: hoursMode === 'SCHEDULED' ? windows : [],
        exceptions: hoursMode === 'SCHEDULED' ? exceptions : [],
      });
      if (!result.ok) {
        notify.error(result.message);
        return;
      }
      setVersion(result.version);
      notify.success('Support hours saved; SLA clocks remain unchanged.');
    });
  const saveSchedulerMode = () =>
    startTransition(async () => {
      const result = await saveSlaSchedulerModeAction(selectedSchedulerMode);
      if (!result.ok) {
        notify.error(result.message);
        return;
      }
      notify.success(`SLA scheduler changed to ${result.mode.toLowerCase()} mode.`);
    });
  const updateWindow = (index: number, patch: Partial<(typeof windows)[number]>) =>
    setWindows(current =>
      current.map((item, candidate) => (candidate === index ? { ...item, ...patch } : item))
    );
  const updateException = (index: number, patch: Partial<(typeof exceptions)[number]>) =>
    setExceptions(current =>
      current.map((item, candidate) => (candidate === index ? { ...item, ...patch } : item))
    );
  const stat = (label: string, value: React.ReactNode) => (
    <div className="min-w-0 rounded-md border border-border bg-muted/30 p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-medium text-foreground">{value}</dd>
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {showOperations && (
        <SettingsSection
          title="Policy simulation"
          description="Preview the priority, urgency, SLA and coverage an alert would get."
          contentClassName="space-y-4 py-4 md:py-5"
        >
          <div className="space-y-2">
            <Label htmlFor="preview-service">Service</Label>
            <Select
              value={serviceId}
              onValueChange={value => {
                setServiceId(value);
                setIntegrationId('none');
              }}
            >
              <SelectTrigger id="preview-service" className="h-10 sm:h-9">
                <SelectValue placeholder="Select service" />
              </SelectTrigger>
              <SelectContent>
                {services.map(item => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="preview-integration">Integration</Label>
            <Select value={integrationId} onValueChange={setIntegrationId}>
              <SelectTrigger id="preview-integration" className="h-10 sm:h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No integration override</SelectItem>
                {eligible.map(item => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="preview-severity">Alert severity</Label>
            <Select value={severity} onValueChange={setSeverity}>
              <SelectTrigger id="preview-severity" className="h-10 sm:h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['critical', 'error', 'warning', 'info'].map(value => (
                  <SelectItem key={value} value={value} className="capitalize">
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button variant="outline" disabled={pending || !serviceId} onClick={runPreview}>
            {pending && <Loader2 aria-hidden="true" className="mr-1.5 h-4 w-4 animate-spin" />}
            Run simulation
          </Button>

          {preview && (
            <div role="status" className="space-y-3 border-t border-border pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-foreground">Result</h3>
                <Badge variant="outline" size="xs" className="font-mono">
                  {preview.sla.source}
                </Badge>
              </div>
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {stat(
                  'Priority',
                  <>
                    {preview.priority.value ?? 'None'}{' '}
                    <span className="font-normal text-muted-foreground">
                      ({preview.priority.scope ?? preview.priority.source})
                    </span>
                  </>
                )}
                {stat(
                  'Urgency',
                  <>
                    {preview.urgency.value}{' '}
                    <span className="font-normal text-muted-foreground">
                      ({preview.urgency.scope ?? preview.urgency.source})
                    </span>
                  </>
                )}
                {stat(
                  'SLA targets',
                  `${Math.round(preview.sla.ackTargetMs / 60000)}m ack · ${Math.round(preview.sla.resolveTargetMs / 60000)}m resolve`
                )}
                {stat('Coverage', `${preview.supportHours.state} · ${preview.engagement.reason}`)}
              </dl>
            </div>
          )}
        </SettingsSection>
      )}

      {showOperations && (
        <SettingsSection
          title="SLA scheduler"
          description="How SLA deadlines are tracked across replicas, with rollout diagnostics."
          contentClassName="space-y-4 py-4 md:py-5"
          footer={
            <div className="flex flex-wrap justify-end">
              <Button
                disabled={pending || selectedSchedulerMode === schedulerMode}
                onClick={saveSchedulerMode}
              >
                {pending && <Loader2 aria-hidden="true" className="mr-1.5 h-4 w-4 animate-spin" />}
                Change scheduler mode
              </Button>
            </div>
          }
        >
          <div className="space-y-2">
            <Label htmlFor="sla-scheduler-mode">Scheduler mode</Label>
            <Select
              value={selectedSchedulerMode}
              onValueChange={value =>
                setSelectedSchedulerMode(value as 'LEGACY' | 'SHADOW' | 'INDEXED')
              }
            >
              <SelectTrigger id="sla-scheduler-mode" className="h-10 sm:h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="LEGACY">Legacy (polling)</SelectItem>
                <SelectItem value="SHADOW">Shadow (dual verification)</SelectItem>
                <SelectItem value="INDEXED" disabled={!schedulerIndexReady}>
                  Indexed (recommended)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <dl className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
            {stat(
              'Online index',
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={
                    schedulerIndexReady
                      ? 'h-2 w-2 rounded-full bg-status-ok'
                      : 'h-2 w-2 rounded-full bg-status-elevated'
                  }
                />
                {schedulerIndexReady ? 'Ready' : 'Not installed'}
              </span>
            )}
            {stat(
              'Shadow audit',
              `${schedulerShadowCleanChecks} clean · ${schedulerShadowMismatches} mismatch`
            )}
            {stat('Missing hints', schedulerMissingHints)}
            {stat('Due transitions', schedulerDue)}
          </dl>
        </SettingsSection>
      )}

      <SettingsSection
        className="lg:col-span-2"
        title={`${supportScopeKey === 'workspace' ? 'Workspace' : 'Service'} support hours`}
        description="Staffed hours and date exceptions. These control responder engagement only and never pause SLA clocks."
        action={
          <Badge variant="outline" size="sm" className="font-mono">
            v{version}
          </Badge>
        }
        contentClassName="space-y-6 py-4 md:py-5"
        footer={
          <div className="flex flex-wrap justify-end">
            <Button disabled={pending} onClick={saveHours}>
              {pending && <Loader2 aria-hidden="true" className="mr-1.5 h-4 w-4 animate-spin" />}
              Save support hours
            </Button>
          </div>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="support-hours-mode">Coverage</Label>
            <Select
              value={hoursMode}
              onValueChange={value => setHoursMode(value as typeof hoursMode)}
            >
              <SelectTrigger id="support-hours-mode" className="h-10 sm:h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {supportScopeKey !== 'workspace' && (
                  <SelectItem value="INHERIT">Inherit workspace schedule</SelectItem>
                )}
                <SelectItem value="ALWAYS">24×7 coverage</SelectItem>
                <SelectItem value="SCHEDULED">Custom schedule</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="support-hours-timezone">Timezone</Label>
            <Input
              id="support-hours-timezone"
              value={timezone}
              onChange={event => setTimezone(event.target.value)}
              placeholder="Asia/Kolkata or UTC"
              className="font-mono"
            />
          </div>
        </div>

        {hoursMode === 'SCHEDULED' && (
          <div className="space-y-6">
            <div className="space-y-3">
              <div className="space-y-1">
                <h3 className="text-sm font-medium text-foreground">Weekly hours</h3>
                <p className="text-xs text-muted-foreground">Times in {timezone || 'UTC'}.</p>
              </div>

              <ul className="grid gap-3 sm:grid-cols-2">
                {DAYS.map((day, dayOfWeek) => {
                  const dayWindows = windows.filter(window => window.dayOfWeek === dayOfWeek);
                  return (
                    <li key={day} className="space-y-2 rounded-md border border-border p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground">{day}</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Add window for ${day}`}
                          className="h-10 sm:h-8"
                          onClick={() =>
                            setWindows(current => [
                              ...current,
                              { dayOfWeek, startMinute: 540, endMinute: 1080 },
                            ])
                          }
                        >
                          <Plus aria-hidden="true" className="mr-1 h-4 w-4" />
                          Add window
                        </Button>
                      </div>
                      {dayWindows.length === 0 && (
                        <p className="text-xs text-muted-foreground">Not staffed</p>
                      )}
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
                              value={asTime(window.startMinute)}
                              className="w-32 font-mono"
                              onChange={event =>
                                updateWindow(absoluteIndex, {
                                  startMinute: asMinute(event.target.value),
                                })
                              }
                            />
                            <span aria-hidden="true" className="text-muted-foreground">
                              –
                            </span>
                            <Input
                              type="time"
                              aria-label={`${day} end`}
                              disabled={window.endMinute === 1440}
                              value={window.endMinute === 1440 ? '' : asTime(window.endMinute)}
                              className="w-32 font-mono"
                              onChange={event =>
                                updateWindow(absoluteIndex, {
                                  endMinute: asMinute(event.target.value),
                                })
                              }
                            />
                            <label className="flex min-h-10 cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground sm:min-h-0">
                              <input
                                type="checkbox"
                                checked={window.endMinute === 1440}
                                onChange={event =>
                                  updateWindow(absoluteIndex, {
                                    endMinute: event.target.checked ? 1440 : 1080,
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
                              aria-label={`Remove ${day} window`}
                              className="ml-auto h-10 w-10 p-0 text-muted-foreground hover:text-destructive sm:h-8 sm:w-8"
                              onClick={() =>
                                setWindows(current =>
                                  current.filter((_, index) => index !== absoluteIndex)
                                )
                              }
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
                  className="h-10 sm:h-8"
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
                >
                  <Plus aria-hidden="true" className="mr-1 h-4 w-4" />
                  Add exception
                </Button>
              </div>

              {exceptions.length === 0 ? (
                <p className="text-sm text-muted-foreground">No exceptions.</p>
              ) : (
                <ul className="divide-y divide-border rounded-md border border-border">
                  {exceptions.map((exception, index) => (
                    <li
                      key={`${exception.localDate}-${index}`}
                      className="grid gap-2 p-3 md:grid-cols-[1.2fr_1.2fr_1fr_1fr_auto]"
                    >
                      <Input
                        type="date"
                        aria-label={`Exception ${index + 1} date`}
                        value={exception.localDate}
                        className="font-mono"
                        onChange={event =>
                          updateException(index, { localDate: event.target.value })
                        }
                      />
                      <Select
                        value={exception.available ? 'AVAILABLE' : 'UNAVAILABLE'}
                        onValueChange={value =>
                          updateException(index, {
                            available: value === 'AVAILABLE',
                            startMinute:
                              value === 'AVAILABLE' ? (exception.startMinute ?? 540) : null,
                            endMinute: value === 'AVAILABLE' ? (exception.endMinute ?? 1080) : null,
                          })
                        }
                      >
                        <SelectTrigger
                          aria-label={`Exception ${index + 1} availability`}
                          className="h-10 sm:h-9"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="UNAVAILABLE">Unavailable (holiday)</SelectItem>
                          <SelectItem value="AVAILABLE">Special coverage</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        type="time"
                        aria-label={`Exception ${index + 1} start`}
                        disabled={!exception.available}
                        value={exception.startMinute === null ? '' : asTime(exception.startMinute)}
                        className="font-mono"
                        onChange={event =>
                          updateException(index, { startMinute: asMinute(event.target.value) })
                        }
                      />
                      <div className="flex items-center gap-2">
                        <Input
                          type="time"
                          aria-label={`Exception ${index + 1} end`}
                          disabled={!exception.available || exception.endMinute === 1440}
                          value={
                            exception.endMinute === null || exception.endMinute === 1440
                              ? ''
                              : asTime(exception.endMinute)
                          }
                          className="flex-1 font-mono"
                          onChange={event =>
                            updateException(index, { endMinute: asMinute(event.target.value) })
                          }
                        />
                        <label className="flex min-h-10 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground sm:min-h-0">
                          <input
                            type="checkbox"
                            disabled={!exception.available}
                            checked={exception.endMinute === 1440}
                            onChange={event =>
                              updateException(index, {
                                endMinute: event.target.checked ? 1440 : 1080,
                              })
                            }
                            className="h-4 w-4 rounded border-border text-primary focus-visible:ring-2 focus-visible:ring-ring"
                          />
                          Midnight
                        </label>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove exception ${index + 1}`}
                        className="h-10 w-10 justify-self-end p-0 text-muted-foreground hover:text-destructive sm:h-9 sm:w-9"
                        onClick={() =>
                          setExceptions(current =>
                            current.filter((_, candidate) => candidate !== index)
                          )
                        }
                      >
                        <Trash2 aria-hidden="true" className="h-4 w-4" />
                      </Button>
                      <Input
                        aria-label={`Exception ${index + 1} label`}
                        className="md:col-span-5"
                        placeholder="Label, e.g. Public holiday (optional)"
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
    </div>
  );
}
