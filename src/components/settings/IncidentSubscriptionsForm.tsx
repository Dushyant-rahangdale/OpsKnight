'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import { saveMyIncidentSubscriptions } from '@/app/(app)/settings/actions';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Button } from '@/components/ui/shadcn/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { notify } from '@/lib/toast';
import type { IncidentSubscriptionsView } from '@/lib/notifications/subscriptions';

const EVENTS = [
  ['TRIGGERED', 'Triggered'],
  ['ACKNOWLEDGED', 'Acknowledged'],
  ['RESOLVED', 'Resolved'],
  ['REOPENED', 'Reopened'],
] as const;
const CHANNELS = [
  ['EMAIL', 'Email'],
  ['PUSH', 'Push'],
  ['SLACK', 'Slack DM'],
] as const;
const URGENCIES = [
  ['HIGH', 'High'],
  ['MEDIUM', 'Medium'],
  ['LOW', 'Low'],
] as const;
const MAX_SERVICES = 20;

type Involved = NonNullable<IncidentSubscriptionsView['involved']>;
type ServiceRow = Omit<IncidentSubscriptionsView['services'][number], 'serviceName'>;

function toggle<T extends string>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter(item => item !== value) : [...list, value];
}

function Checks<T extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: readonly T[];
  onChange: (next: T[]) => void;
}) {
  return (
    <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <legend className="sr-only">{legend}</legend>
      <span className="w-full text-muted-foreground sm:w-24" aria-hidden>
        {legend}
      </span>
      {options.map(([key, label]) => (
        <label key={key} className="inline-flex items-center gap-1.5">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={value.includes(key)}
            onChange={() => onChange(toggle(value, key))}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

/** Profile → Notifications: non-paging "notify me when" subscriptions. */
export default function IncidentSubscriptionsForm({
  view,
  services,
}: {
  view: IncidentSubscriptionsView;
  services: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [involved, setInvolved] = useState<Involved | null>(view.involved);
  const [rows, setRows] = useState<ServiceRow[]>(
    view.services.map(({ serviceName: _name, ...row }) => row)
  );
  const [saving, startSaving] = useTransition();
  const names = new Map(view.services.map(row => [row.serviceId, row.serviceName]));
  for (const service of services) names.set(service.id, service.name);
  const unused = services.filter(service => !rows.some(row => row.serviceId === service.id));

  const update = (index: number, patch: Partial<ServiceRow>) =>
    setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const save = () =>
    startSaving(async () => {
      try {
        const result = await saveMyIncidentSubscriptions(
          { involved, services: rows },
          view.revision
        );
        if (result.error) notify.error(result.error);
        else {
          notify.success('Subscriptions saved');
          router.refresh();
        }
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'Could not save subscriptions');
      }
    });

  return (
    <SettingsSection
      id="incident-subscriptions"
      title="Incident subscriptions"
      description="Stay informed without being paged. These never call or text you, and quiet hours hold them back."
    >
      <div className="space-y-6 py-2">
        <section className="space-y-2" aria-labelledby="involved-heading">
          <h3 id="involved-heading" className="text-sm font-medium">
            Incidents I am involved in
          </h3>
          <p className="text-sm text-muted-foreground">
            Updates on incidents assigned to you, that paged you or that you watch.
          </p>
          <label className="inline-flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={involved !== null}
              onChange={event =>
                setInvolved(
                  event.target.checked
                    ? { events: ['ACKNOWLEDGED', 'RESOLVED', 'REOPENED'], channels: ['EMAIL'] }
                    : null
                )
              }
            />
            Choose channels myself (off: every enabled channel, as before)
          </label>
          {involved && (
            <div className="space-y-1 pl-6">
              <Checks
                legend="Events"
                options={EVENTS.filter(([key]) => key !== 'TRIGGERED')}
                value={involved.events}
                onChange={next => setInvolved({ ...involved, events: next })}
              />
              <Checks
                legend="Also via"
                options={CHANNELS}
                value={involved.channels}
                onChange={next => setInvolved({ ...involved, channels: next })}
              />
            </div>
          )}
        </section>

        <section className="space-y-3" aria-labelledby="services-heading">
          <h3 id="services-heading" className="text-sm font-medium">
            Services I follow
          </h3>
          {rows.length === 0 && (
            <p className="text-sm text-muted-foreground">You do not follow any service.</p>
          )}
          <ul className="space-y-3">
            {rows.map((row, index) => (
              <li
                key={row.serviceId}
                className="space-y-1 rounded-md border p-3"
                aria-label={names.get(row.serviceId) ?? row.serviceId}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">
                    {names.get(row.serviceId) ?? row.serviceId}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Stop following"
                    onClick={() => setRows(rows.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <Checks
                  legend="Events"
                  options={EVENTS}
                  value={row.events}
                  onChange={next => update(index, { events: next })}
                />
                <Checks
                  legend="Urgency"
                  options={URGENCIES}
                  value={row.urgencies}
                  onChange={next => update(index, { urgencies: next })}
                />
                <Checks
                  legend="Also via"
                  options={CHANNELS}
                  value={row.channels}
                  onChange={next => update(index, { channels: next })}
                />
              </li>
            ))}
          </ul>
          {unused.length > 0 && rows.length < MAX_SERVICES && (
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-muted-foreground" aria-hidden />
              <Select
                value=""
                onValueChange={serviceId =>
                  setRows([
                    ...rows,
                    { serviceId, urgencies: [], events: ['TRIGGERED', 'RESOLVED'], channels: [] },
                  ])
                }
              >
                <SelectTrigger className="w-64" aria-label="Follow a service">
                  <SelectValue placeholder="Follow a service" />
                </SelectTrigger>
                <SelectContent>
                  {unused.map(service => (
                    <SelectItem key={service.id} value={service.id}>
                      {service.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            No urgency ticked means every urgency. In-app notifications are always sent.
          </p>
        </section>

        <Button type="button" onClick={save} disabled={saving}>
          {saving ? 'Saving…' : 'Save subscriptions'}
        </Button>
      </div>
    </SettingsSection>
  );
}
