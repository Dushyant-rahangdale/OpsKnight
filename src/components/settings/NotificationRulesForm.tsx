'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { saveMyNotificationRules } from '@/app/(app)/settings/actions';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { notify } from '@/lib/toast';
import type {
  NotificationRuleChannel,
  NotificationRuleStep,
  NotificationRulesView,
} from '@/lib/notifications/rules';

const MAX_STEPS = 10;
const LABELS = new Map<NotificationRuleChannel, string>([
  ['PUSH', 'Push'],
  ['SMS', 'SMS'],
  ['VOICE', 'Phone call'],
  ['EMAIL', 'Email'],
  ['WHATSAPP', 'WhatsApp'],
  ['SLACK', 'Slack DM'],
]);

type Urgency = 'high' | 'low';

function StepList({
  urgency,
  steps,
  available,
  onChange,
}: {
  urgency: Urgency;
  steps: NotificationRuleStep[];
  available: NotificationRuleChannel[];
  onChange: (steps: NotificationRuleStep[]) => void;
}) {
  const update = (index: number, patch: Partial<NotificationRuleStep>) =>
    onChange(steps.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...steps];
    next.splice(index + by, 0, ...next.splice(index, 1));
    onChange(next);
  };
  const title = urgency === 'high' ? 'High urgency (and medium)' : 'Low urgency';
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{title}</legend>
      {steps.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No rules: every enabled channel is used at once, as before.
        </p>
      )}
      <ol className="space-y-2">
        {steps.map((step, index) => {
          const unavailable = !available.includes(step.channel);
          return (
            <li
              key={index}
              className="flex flex-wrap items-center gap-2 text-sm"
              aria-label={`${title} step ${index + 1}`}
            >
              <Select
                value={step.channel}
                onValueChange={value =>
                  update(index, { channel: value as NotificationRuleChannel })
                }
              >
                <SelectTrigger className="w-40" aria-label="Channel">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set([...available, step.channel])].map(channel => (
                    <SelectItem key={channel} value={channel}>
                      {LABELS.get(channel) ?? channel}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span>after</span>
              <Input
                type="number"
                min={0}
                max={60}
                className="w-20"
                aria-label="Delay in minutes"
                value={step.delayMinutes}
                onChange={event =>
                  update(index, {
                    delayMinutes: Math.max(0, Math.min(60, Number(event.target.value) || 0)),
                  })
                }
              />
              <span>min</span>
              {unavailable && (
                <span className="text-xs text-destructive">Not currently reachable</span>
              )}
              <div className="ml-auto flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Move up"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Move down"
                  disabled={index === steps.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Remove step"
                  onClick={() => onChange(steps.filter((_, i) => i !== index))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={available.length === 0 || steps.length >= MAX_STEPS}
        onClick={() => {
          const last = steps.at(-1);
          onChange([
            ...steps,
            { channel: available[0], delayMinutes: last ? Math.min(60, last.delayMinutes + 2) : 0 },
          ]);
        }}
      >
        <Plus className="mr-1 h-4 w-4" /> Add step
      </Button>
    </fieldset>
  );
}

/** Profile → Notifications: personal paging rules (channel X after N minutes) per urgency. */
export default function NotificationRulesForm({ view }: { view: NotificationRulesView }) {
  const router = useRouter();
  const [high, setHigh] = useState(view.high);
  const [low, setLow] = useState(view.low);
  const [saving, startSaving] = useTransition();
  // No HIGH steps means the legacy fan-out over every available channel.
  const highChannels = high.length > 0 ? high.map(step => step.channel) : view.availableChannels;
  const phoneGap = !highChannels.some(
    channel =>
      (channel === 'VOICE' || channel === 'SMS') && view.availableChannels.includes(channel)
  );

  const save = () =>
    startSaving(async () => {
      try {
        const result = await saveMyNotificationRules({ high, low }, view.revision);
        if (result.error) notify.error(result.error);
        else {
          notify.success('Notification rules saved');
          router.refresh();
        }
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'Could not save notification rules');
      }
    });

  return (
    <SettingsSection
      id="notification-rules"
      title="Notification rules"
      description="When you are paged, OpsKnight works down these steps until the incident is acknowledged, resolved, snoozed or handed to someone else."
    >
      <div className="space-y-6 py-2">
        {phoneGap && (
          <Alert variant="destructive">
            <AlertTitle>High-urgency pages cannot ring your phone</AlertTitle>
            <AlertDescription>
              Add a phone call or SMS step (enable it and add your number above first), so a page
              reaches you when you are away from your desk.
            </AlertDescription>
          </Alert>
        )}
        <StepList
          urgency="high"
          steps={high}
          available={view.availableChannels}
          onChange={setHigh}
        />
        <StepList urgency="low" steps={low} available={view.availableChannels} onChange={setLow} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save rules'}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => {
              setHigh(view.recommended.high);
              setLow(view.recommended.low);
            }}
          >
            Use recommended
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Steps only use channels that are enabled and working above. Use the test buttons there to
          check each one. If a channel fails permanently, the next step is sent straight away. Each
          list uses a channel at most twice, with at least 2 minutes between its two steps.
        </p>
      </div>
    </SettingsSection>
  );
}
