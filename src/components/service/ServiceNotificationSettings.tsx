'use client';

import SlackDestinationConditions from './SlackDestinationConditions';
import TeamsChannelsSection from './notifications/TeamsChannelsSection';
import { useState, useEffect, useRef, useCallback, useId } from 'react';
import { logger } from '@/lib/logger';
import ConfirmDialog from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { Bell, Radio, RefreshCw, Send, Webhook } from 'lucide-react';
import { cn } from '@/lib/utils';
import Link from 'next/link';
import { SlackLogo, MicrosoftTeamsLogo } from '@/components/common/BrandLogos';
import { NativeCheckbox } from '@/components/ui/NativeCheckbox';
import { updateServiceNotificationSettings } from '@/app/(app)/services/actions';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { fieldClass } from '@/components/settings/form-kit';
import {
  isDispatchableServiceChannel,
  unsupportedServiceChannels,
} from '@/lib/service-notification-settings';

const MAX_SLACK_DESTINATIONS = 3;
const smallButton = 'h-10 sm:h-8';
/** A selectable row: a whole-row label around a checkbox, with a visible focus ring from the checkbox. */
const optionRow =
  'flex min-h-10 min-w-0 cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors';

const TRIGGERS = [
  {
    id: 'notifyTriggered',
    title: 'Triggered',
    body: 'A new incident opens.',
  },
  {
    id: 'notifyAck',
    title: 'Acknowledged',
    body: 'A responder takes ownership.',
  },
  {
    id: 'notifyResolved',
    title: 'Resolved',
    body: 'The incident is resolved.',
  },
  {
    id: 'notifySla',
    title: 'SLA breach',
    body: 'An incident misses its SLA target.',
  },
] as const;

const CHANNEL_TYPES = [
  {
    id: 'SLACK',
    name: 'Slack',
    icon: <SlackLogo className="h-4 w-4 shrink-0" />,
    desc: 'Post cards to Slack channels.',
  },
  {
    id: 'MICROSOFT_TEAMS',
    name: 'Microsoft Teams',
    icon: <MicrosoftTeamsLogo className="h-4 w-4 shrink-0" />,
    desc: 'Post cards to Teams channels.',
  },
  {
    id: 'WEBHOOK',
    name: 'Outbound webhooks',
    icon: <Webhook className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />,
    desc: 'Send incident JSON to this service’s webhooks.',
  },
];

type ServiceNotificationSettingsProps = {
  serviceId: string;
  /** Service revision the form was loaded with; Save is refused if the service changed since. */
  revision: number;
  serviceNotificationChannels: string[];
  slackChannel: string | null;
  /** The stored Slack webhook is a secret: the page only says whether one is configured. */
  slackWebhookConfigured: boolean;
  slackIntegration: {
    id: string;
    workspaceName: string | null;
    workspaceId: string;
    enabled: boolean;
  } | null;
  serviceNotifyOnTriggered: boolean;
  serviceNotifyOnAck: boolean;
  serviceNotifyOnResolved: boolean;
  serviceNotifyOnSlaBreach: boolean;
};

export default function ServiceNotificationSettings({
  serviceId,
  revision: initialRevision,
  serviceNotificationChannels,
  slackChannel,
  slackWebhookConfigured,
  slackIntegration,
  serviceNotifyOnTriggered,
  serviceNotifyOnAck,
  serviceNotifyOnResolved,
  serviceNotifyOnSlaBreach,
}: ServiceNotificationSettingsProps) {
  const saveNotificationSettings = updateServiceNotificationSettings.bind(null, serviceId);
  // Link and unlink write immediately and bump the service revision; each follow-up read reports the
  // new one so this form's own changes never make its Save look stale.
  const [revision, setRevision] = useState(initialRevision);
  const adoptRevision = useCallback((response: unknown) => {
    const next = (response as { data?: { serviceRevision?: unknown } } | null)?.data
      ?.serviceRevision;
    if (typeof next === 'number') setRevision(next);
  }, []);
  // Legacy EMAIL/SMS/PUSH/WHATSAPP values never deliver; they are left out of the form and dropped on save.
  const ignoredStoredChannels = unsupportedServiceChannels(serviceNotificationChannels || []);
  const [channels, setChannels] = useState<string[]>(
    (serviceNotificationChannels || []).filter(isDispatchableServiceChannel)
  );
  const [notifyOnTriggered, setNotifyOnTriggered] = useState(serviceNotifyOnTriggered ?? true);
  const [notifyOnAck, setNotifyOnAck] = useState(serviceNotifyOnAck ?? true);
  const [notifyOnResolved, setNotifyOnResolved] = useState(serviceNotifyOnResolved ?? true);
  const [notifyOnSlaBreach, setNotifyOnSlaBreach] = useState(serviceNotifyOnSlaBreach ?? false);
  const [selectedSlackChannel, setSelectedSlackChannel] = useState(slackChannel || '');
  const [slackChannels, setSlackChannels] = useState<
    Array<{ id: string; name: string; isMember: boolean; isPrivate: boolean }>
  >([]);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [channelsError, setChannelsError] = useState<string | null>(null);
  const [joinState, setJoinState] = useState<{
    status: 'idle' | 'joining' | 'success' | 'error';
    message: string | null;
    channelId: string | null;
  }>({ status: 'idle', message: null, channelId: null });

  // Slack multi-channel destinations
  const [existingSlackDests, setExistingSlackDests] = useState<
    Array<{
      id: string;
      channelId: string;
      channelName: string | null;
      isPrivate: boolean;
      enabled: boolean;
      priorities?: string[];
      urgencies?: string[];
    }>
  >([]);
  const [slackLinking, setSlackLinking] = useState(false);
  const [slackLinkResult, setSlackLinkResult] = useState<{
    status: 'success' | 'error';
    message: string;
  } | null>(null);

  const refreshSlackDestinations = useCallback(() => {
    fetch(`/api/slack/destinations?serviceId=${encodeURIComponent(serviceId)}`)
      .then(r => r.json())
      .then(d => {
        adoptRevision(d);
        const dests = (d?.data?.destinations ?? d?.destinations ?? []) as typeof existingSlackDests;
        if (Array.isArray(dests)) {
          setExistingSlackDests(dests);
        }
      })
      .catch(() => undefined);
  }, [serviceId, adoptRevision]);

  useEffect(() => {
    if (channels.includes('SLACK') || slackIntegration) {
      refreshSlackDestinations();
    }
  }, [channels, slackIntegration, refreshSlackDestinations]);

  // Ref for native validation (if using hidden native select for form submission)
  const selectRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const slackRemovalConfirmed = useRef(false);
  const [slackWebhookTyped, setSlackWebhookTyped] = useState(false);
  const hasSlackWebhook = slackWebhookConfigured || slackWebhookTyped;
  const [confirmSlackRemoval, setConfirmSlackRemoval] = useState(false);

  // Validation effect - adapted for custom select
  useEffect(() => {
    if (!selectRef.current) return;

    if (!channels.includes('SLACK') || existingSlackDests.length > 0 || !selectedSlackChannel) {
      selectRef.current.setCustomValidity('');
      return;
    }

    const channel = slackChannels.find(ch => ch.name === selectedSlackChannel);
    if (channel && !channel.isMember && !channel.isPrivate) {
      selectRef.current.setCustomValidity('Bot must be connected to this channel before saving.');
    } else {
      selectRef.current.setCustomValidity('');
    }
  }, [selectedSlackChannel, slackChannels, channels, existingSlackDests.length]);

  const refreshChannels = () => {
    if (!slackIntegration) return;
    setLoadingChannels(true);
    setChannelsError(null);
    fetch(`/api/slack/channels?serviceId=${encodeURIComponent(serviceId)}`)
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Failed to load channels');
        return data;
      })
      .then(data => {
        if (data.channels) setSlackChannels(data.channels);
      })
      .catch(err => setChannelsError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoadingChannels(false));
  };

  // Fetch Slack channels when Slack is selected or integration exists
  useEffect(() => {
    if (slackIntegration) {
      queueMicrotask(() => {
        setLoadingChannels(true);
        setChannelsError(null);
      });
      fetch(`/api/slack/channels?serviceId=${encodeURIComponent(serviceId)}`)
        .then(async res => {
          const data = await res.json();
          if (!res.ok) {
            const errorMessage =
              typeof data?.error === 'string' ? data.error : 'Failed to load Slack channels.';
            throw new Error(errorMessage);
          }
          return data;
        })
        .then(data => {
          if (data.channels) {
            setSlackChannels(data.channels);
          }
        })
        .catch(err => {
          const errorMessage = err instanceof Error ? err.message : String(err);
          setChannelsError(errorMessage);
          if (err instanceof Error) {
            logger.error('Failed to fetch Slack channels', { error: err.message });
          } else {
            logger.error('Failed to fetch Slack channels', { error: String(err) });
          }
        })
        .finally(() => setLoadingChannels(false));
    }
  }, [slackIntegration, serviceId]);

  const handleSlackChannelChange = (channelName: string) => {
    setSelectedSlackChannel(channelName);
    setJoinState({ status: 'idle', message: null, channelId: null });

    if (!channelName) return;

    const channel = slackChannels.find(ch => ch.name === channelName);
    if (!channel) return;

    // Just show status information - do NOT auto-join
    if (channel.isMember) {
      setJoinState({
        status: 'success',
        message: `OpsKnight is in #${channel.name} and ready to post.`,
        channelId: channel.id,
      });
    } else if (channel.isPrivate) {
      setJoinState({
        status: 'error',
        message: `OpsKnight is not in #${channel.name}. Private channels need an invite: run /invite @OpsKnight in Slack.`,
        channelId: channel.id,
      });
    } else {
      setJoinState({
        status: 'error',
        message: `OpsKnight is not in #${channel.name} yet. Add the bot to the channel before linking it.`,
        channelId: channel.id,
      });
    }
  };

  const handleConnectBot = async () => {
    const channel = slackChannels.find(ch => ch.name === selectedSlackChannel);
    if (!channel || channel.isMember || channel.isPrivate) return;

    setJoinState({
      status: 'joining',
      message: `Adding the bot to #${channel.name}…`,
      channelId: channel.id,
    });

    try {
      const response = await fetch('/api/slack/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: channel.id, serviceId }),
      });

      const data = await response.json();
      if (!response.ok) {
        const errorCode = typeof data?.error === 'string' ? data.error : 'unknown_error';
        const friendlyMessage =
          errorCode === 'missing_scope'
            ? 'Missing Slack scope: channels:join. Update scopes and reconnect the Slack app.'
            : errorCode === 'not_allowed' || errorCode === 'restricted_action'
              ? 'Slack blocked this action. Check app permissions and try again.'
              : errorCode === 'not_in_channel'
                ? 'Bot must be invited for private channels.'
                : 'Failed to add bot to channel.';

        setJoinState({
          status: 'error',
          message: friendlyMessage,
          channelId: channel.id,
        });
        return;
      }

      setSlackChannels(prev =>
        prev.map(ch => (ch.id === channel.id ? { ...ch, isMember: true } : ch))
      );
      setJoinState({
        status: 'success',
        message: `Bot added to #${channel.name}. It is ready to post.`,
        channelId: channel.id,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error('Failed to join Slack channel', { error: errorMessage });
      setJoinState({
        status: 'error',
        message: 'Failed to add bot to channel. Try again.',
        channelId: channel.id,
      });
    }
  };

  const handleLinkSlackChannel = async (channelOverride?: {
    id: string;
    name: string;
    isPrivate: boolean;
  }) => {
    const target =
      channelOverride ??
      slackChannels.find(ch => ch.name === selectedSlackChannel || ch.id === selectedSlackChannel);
    if (!target) return;
    setSlackLinking(true);
    setSlackLinkResult(null);
    try {
      const res = await fetch('/api/slack/destinations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId,
          channelId: target.id,
          channelName: target.name,
          isPrivate: target.isPrivate,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(data?.error || data?.userMessage || 'Failed to link Slack channel');
      refreshSlackDestinations();
      setSelectedSlackChannel('');
      setJoinState({ status: 'idle', message: null, channelId: null });
      setSlackLinkResult({
        status: 'success',
        message: `Linked #${target.name} for notifications.`,
      });
    } catch (e) {
      setSlackLinkResult({
        status: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSlackLinking(false);
      setTimeout(() => setSlackLinkResult(null), 3500);
    }
  };

  const handleUnlinkSlackChannel = async (destId: string) => {
    setSlackLinking(true);
    try {
      const res = await fetch(
        `/api/slack/destinations?serviceId=${encodeURIComponent(serviceId)}&destinationId=${encodeURIComponent(destId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) throw new Error('Failed to unlink');
      refreshSlackDestinations();
      setSlackLinkResult({
        status: 'success',
        message: 'Slack channel unlinked.',
      });
    } catch (e) {
      setSlackLinkResult({
        status: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSlackLinking(false);
      setTimeout(() => setSlackLinkResult(null), 3000);
    }
  };

  const handleTestSlackDestination = async (dest: {
    id: string;
    channelId: string;
    channelName: string | null;
  }) => {
    setSlackLinking(true);
    try {
      const res = await fetch('/api/slack/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId,
          destinationId: dest.id,
          channelId: dest.channelId,
          channelName: dest.channelName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Test notification failed');
      setSlackLinkResult({
        status: 'success',
        message: `Test message sent to #${dest.channelName ?? dest.channelId}.`,
      });
    } catch (e) {
      setSlackLinkResult({
        status: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSlackLinking(false);
      setTimeout(() => setSlackLinkResult(null), 3500);
    }
  };

  const memberCount = slackChannels.reduce(
    (count, channel) => count + (channel.isMember ? 1 : 0),
    0
  );
  const selectedChannel = selectedSlackChannel
    ? slackChannels.find(ch => ch.name === selectedSlackChannel)
    : undefined;
  const selectedChannelLinked = existingSlackDests.some(
    d => d.channelId === selectedChannel?.id || d.channelName === selectedChannel?.name
  );

  const triggerState: Record<(typeof TRIGGERS)[number]['id'], [boolean, (v: boolean) => void]> = {
    notifyTriggered: [notifyOnTriggered, setNotifyOnTriggered],
    notifyAck: [notifyOnAck, setNotifyOnAck],
    notifyResolved: [notifyOnResolved, setNotifyOnResolved],
    notifySla: [notifyOnSlaBreach, setNotifyOnSlaBreach],
  };
  const activeTriggers = [
    notifyOnTriggered,
    notifyOnAck,
    notifyOnResolved,
    notifyOnSlaBreach,
  ].filter(Boolean).length;

  // Unsaved = the form fields differ from what was loaded. Link/unlink/test write immediately and
  // never count. The page remounts this form on a new revision, which resets it after a save.
  const [webhookFieldEdited, setWebhookFieldEdited] = useState(false);
  const initialChannels = (serviceNotificationChannels || []).filter(isDispatchableServiceChannel);
  const unsaved =
    webhookFieldEdited ||
    notifyOnTriggered !== (serviceNotifyOnTriggered ?? true) ||
    notifyOnAck !== (serviceNotifyOnAck ?? true) ||
    notifyOnResolved !== (serviceNotifyOnResolved ?? true) ||
    notifyOnSlaBreach !== (serviceNotifyOnSlaBreach ?? false) ||
    channels.length !== initialChannels.length ||
    channels.some(ch => !initialChannels.includes(ch));

  const slackSelectId = useId();
  const webhookHelpId = useId();

  return (
    <div className="space-y-4">
      {ignoredStoredChannels.length > 0 && (
        <InlineNotice tone="warning" title="Some stored channels are never sent">
          This service still lists {ignoredStoredChannels.join(', ')}. Service-level channels
          support Slack, Teams and webhooks only, so these send nothing. Saving this form removes
          them; use escalation policies or user notification preferences for email, SMS, push and
          WhatsApp.
        </InlineNotice>
      )}

      <form
        ref={formRef}
        action={saveNotificationSettings}
        onSubmit={e => {
          // Saving without Slack clears its webhook/channel and disables every linked
          // destination, which must then be re-linked by hand: confirm first.
          const removesSlack =
            serviceNotificationChannels.includes('SLACK') &&
            !channels.includes('SLACK') &&
            Boolean(
              slackWebhookConfigured || slackChannel || existingSlackDests.some(d => d.enabled)
            );
          if (removesSlack && !slackRemovalConfirmed.current) {
            e.preventDefault();
            setConfirmSlackRemoval(true);
          }
        }}
        className="space-y-4"
      >
        <input type="hidden" name="expectedRevision" value={revision} />
        {/* Submit an explicit snapshot so an empty selection cannot be confused with a missing field. */}
        <input
          type="hidden"
          name="serviceNotificationChannelsJson"
          value={JSON.stringify(channels)}
        />
        <input
          type="hidden"
          name="slackChannel"
          value={
            existingSlackDests[0]?.channelName ||
            existingSlackDests[0]?.channelId ||
            selectedSlackChannel ||
            ''
          }
        />
        {/* Hidden input for validation */}
        <input
          ref={selectRef}
          aria-label="Slack channel"
          style={{ opacity: 0, height: 1, position: 'absolute' }}
          tabIndex={-1}
          // Not readOnly: read-only inputs are barred from constraint validation, so `required`
          // and setCustomValidity would never block a Slack save with nowhere to send.
          required={
            channels.includes('SLACK') && existingSlackDests.length === 0 && !hasSlackWebhook
          }
          value={
            channels.includes('SLACK')
              ? existingSlackDests[0]?.channelName ||
                existingSlackDests[0]?.channelId ||
                selectedSlackChannel ||
                (hasSlackWebhook ? 'webhook' : '')
              : ''
          }
          onChange={() => {}}
        />
        <input type="hidden" name="serviceNotifyOnTriggered" value={String(notifyOnTriggered)} />
        <input type="hidden" name="serviceNotifyOnAck" value={String(notifyOnAck)} />
        <input type="hidden" name="serviceNotifyOnResolved" value={String(notifyOnResolved)} />
        <input type="hidden" name="serviceNotifyOnSlaBreach" value={String(notifyOnSlaBreach)} />

        <SettingsSection
          title="Incident event triggers"
          icon={<Bell className="h-4 w-4" />}
          description="Choose which incident changes this service posts to its chat channels and webhooks. On-call paging is not affected."
          action={
            <Badge variant={activeTriggers > 0 ? 'info' : 'secondary'} size="xs">
              {activeTriggers} of {TRIGGERS.length} on
            </Badge>
          }
          contentClassName="py-4"
        >
          <fieldset>
            <legend className="sr-only">Post an update when</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {TRIGGERS.map(trigger => {
                const [checked, setChecked] = triggerState[trigger.id];
                return (
                  <label
                    key={trigger.id}
                    htmlFor={trigger.id}
                    className={cn(
                      optionRow,
                      checked
                        ? 'border-primary/40 bg-primary/5'
                        : 'border-border bg-card hover:bg-muted/40'
                    )}
                  >
                    <Checkbox
                      id={trigger.id}
                      checked={checked}
                      onCheckedChange={c => setChecked(!!c)}
                      aria-describedby={`${trigger.id}-hint`}
                      className="mt-0.5 h-4 w-4 shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-foreground">
                        {trigger.title}
                      </span>
                      <span
                        id={`${trigger.id}-hint`}
                        className="block text-xs text-muted-foreground"
                      >
                        {trigger.body}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </SettingsSection>

        <SettingsSection
          title="Channels"
          icon={<Radio className="h-4 w-4" />}
          description="Turn on the places this service posts incident updates."
          action={
            <Badge variant={channels.length > 0 ? 'success' : 'secondary'} size="xs">
              {channels.length} on
            </Badge>
          }
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Outbound webhook URLs are configured separately from channel routing.</span>
              <Link
                href={`/services/${serviceId}?tab=settings&section=webhooks`}
                scroll={false}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Manage outbound webhooks →
              </Link>
            </div>
          }
          contentClassName="py-4"
        >
          <fieldset>
            <legend className="sr-only">Notification channels</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {CHANNEL_TYPES.map(item => {
                const checked = channels.includes(item.id);
                return (
                  <label
                    key={item.id}
                    htmlFor={`channel-${item.id}`}
                    className={cn(
                      optionRow,
                      checked
                        ? 'border-primary/40 bg-primary/5'
                        : 'border-border bg-card hover:bg-muted/40'
                    )}
                  >
                    <Checkbox
                      id={`channel-${item.id}`}
                      checked={checked}
                      onCheckedChange={c => {
                        if (c) {
                          setChannels([...channels, item.id]);
                        } else {
                          setChannels(channels.filter(ch => ch !== item.id));
                        }
                      }}
                      aria-describedby={`channel-${item.id}-hint`}
                      className="mt-0.5 h-4 w-4 shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                        {item.icon}
                        {item.name}
                      </span>
                      <span
                        id={`channel-${item.id}-hint`}
                        className="block text-xs text-muted-foreground"
                      >
                        {item.desc}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </SettingsSection>

        {channels.includes('SLACK') && (
          <SettingsSection
            title="Slack channels"
            icon={<SlackLogo className="h-4 w-4" />}
            description={
              <>
                Post incident cards to up to {MAX_SLACK_DESTINATIONS} Slack channels. The workspace
                is managed in{' '}
                <Link
                  href="/settings/integrations/slack"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Slack settings
                </Link>
                .
              </>
            }
            action={
              existingSlackDests.length > 0 ? (
                <Badge variant="success" size="xs">
                  {existingSlackDests.length} of {MAX_SLACK_DESTINATIONS} linked
                </Badge>
              ) : slackIntegration ? (
                <Badge variant="secondary" size="xs">
                  Not linked
                </Badge>
              ) : (
                <Badge variant="warning" size="xs">
                  Not connected
                </Badge>
              )
            }
            contentClassName="space-y-4 py-4"
          >
            {!slackIntegration ? (
              <InlineNotice tone="warning" title="Slack is not connected yet">
                Ask an admin to connect Slack in{' '}
                <Link
                  href="/settings/integrations/slack"
                  className="font-medium underline underline-offset-4"
                >
                  Settings → Integrations → Slack
                </Link>{' '}
                to choose channels.
              </InlineNotice>
            ) : (
              <>
                {existingSlackDests.length > 0 && (
                  <ul
                    aria-label="Linked Slack channels"
                    className="divide-y divide-border rounded-md border border-border"
                  >
                    {existingSlackDests.map(dest => (
                      <li key={dest.id} className="flex flex-wrap items-center gap-3 px-3 py-3">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="min-w-0 break-all text-sm font-medium text-foreground">
                            #{dest.channelName ?? dest.channelId}
                          </span>
                          {dest.isPrivate && (
                            <Badge variant="outline" size="xs">
                              Private
                            </Badge>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className={smallButton}
                            disabled={slackLinking}
                            aria-label={`Send a test message to #${dest.channelName ?? dest.channelId}`}
                            onClick={() => void handleTestSlackDestination(dest)}
                          >
                            <Send aria-hidden="true" /> Test
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className={cn(
                              smallButton,
                              'text-destructive hover:bg-destructive/10 hover:text-destructive'
                            )}
                            disabled={slackLinking}
                            aria-label={`Unlink #${dest.channelName ?? dest.channelId}`}
                            onClick={() => void handleUnlinkSlackChannel(dest.id)}
                          >
                            Unlink
                          </Button>
                        </div>
                        <SlackDestinationConditions
                          key={`${dest.id}:${(dest.priorities ?? []).join()}:${(dest.urgencies ?? []).join()}`}
                          serviceId={serviceId}
                          channelId={dest.channelId}
                          channelName={dest.channelName}
                          priorities={dest.priorities ?? []}
                          urgencies={dest.urgencies ?? []}
                          onSaved={refreshSlackDestinations}
                        />
                      </li>
                    ))}
                  </ul>
                )}

                {slackLinkResult && (
                  <InlineNotice tone={slackLinkResult.status === 'success' ? 'success' : 'error'}>
                    {slackLinkResult.message}
                  </InlineNotice>
                )}

                {existingSlackDests.length >= MAX_SLACK_DESTINATIONS ? (
                  <p className="text-sm text-muted-foreground">
                    {MAX_SLACK_DESTINATIONS} channels are linked, the most allowed. Unlink one to
                    add another.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <label
                        htmlFor={slackSelectId}
                        className="text-sm font-medium text-foreground"
                      >
                        {existingSlackDests.length > 0 ? 'Add another channel' : 'Add a channel'}
                      </label>
                      <span className="text-xs text-muted-foreground">
                        The bot is in {memberCount} channel{memberCount === 1 ? '' : 's'}
                      </span>
                    </div>

                    {loadingChannels ? (
                      <p role="status" className="text-sm text-muted-foreground">
                        Loading channels from Slack…
                      </p>
                    ) : channelsError ? (
                      <p role="alert" className="text-sm text-destructive">
                        {channelsError}
                      </p>
                    ) : slackChannels.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No channels found. Check the Slack app’s scopes and that the workspace is
                        connected.
                      </p>
                    ) : (
                      <div className="flex gap-2">
                        <div className="min-w-0 flex-1">
                          <Select
                            // The legacy service.slackChannel seeds the selection with the channel
                            // already linked: showing it in the trigger repeats the list entry.
                            value={
                              existingSlackDests.some(
                                d =>
                                  d.channelName === selectedSlackChannel ||
                                  d.channelId === selectedSlackChannel
                              )
                                ? ''
                                : selectedSlackChannel
                            }
                            onValueChange={handleSlackChannelChange}
                          >
                            <SelectTrigger id={slackSelectId} className="w-full">
                              <SelectValue placeholder="Choose a channel" />
                            </SelectTrigger>
                            <SelectContent>
                              {slackChannels.map(ch => {
                                const isAlreadyLinked = existingSlackDests.some(
                                  d => d.channelId === ch.id || d.channelName === ch.name
                                );
                                return (
                                  <SelectItem
                                    key={ch.id}
                                    value={ch.name}
                                    disabled={isAlreadyLinked}
                                  >
                                    #{ch.name}
                                    {ch.isPrivate ? ' (private)' : ''}
                                    {isAlreadyLinked
                                      ? ' (already linked)'
                                      : ch.isMember
                                        ? ' · bot added'
                                        : ''}
                                  </SelectItem>
                                );
                              })}
                            </SelectContent>
                          </Select>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="shrink-0"
                          onClick={refreshChannels}
                          disabled={loadingChannels}
                          aria-label="Refresh the Slack channel list"
                        >
                          <RefreshCw
                            aria-hidden="true"
                            className={cn(loadingChannels && 'animate-spin')}
                          />
                        </Button>
                      </div>
                    )}

                    {joinState.status !== 'idle' && joinState.message && (
                      <InlineNotice
                        tone={
                          joinState.status === 'success'
                            ? 'success'
                            : joinState.status === 'error'
                              ? 'warning'
                              : 'info'
                        }
                      >
                        {joinState.message}
                      </InlineNotice>
                    )}

                    {selectedChannel && (
                      <div className="flex flex-wrap gap-2">
                        {!selectedChannel.isMember && !selectedChannel.isPrivate && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className={smallButton}
                            loading={joinState.status === 'joining'}
                            onClick={() => void handleConnectBot()}
                          >
                            Add bot to #{selectedChannel.name}
                          </Button>
                        )}
                        {!selectedChannelLinked && (
                          <Button
                            type="button"
                            size="sm"
                            className={smallButton}
                            loading={slackLinking}
                            disabled={
                              slackLinking ||
                              (!selectedChannel.isMember && !selectedChannel.isPrivate)
                            }
                            onClick={() => void handleLinkSlackChannel(selectedChannel)}
                          >
                            Link channel
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2 border-t border-border pt-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <label
                      htmlFor="slackWebhookUrl"
                      className="text-sm font-medium text-foreground"
                    >
                      Slack webhook URL (legacy)
                    </label>
                    {slackWebhookConfigured ? (
                      <Badge variant="outline" size="xs">
                        Configured
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">Optional</span>
                    )}
                  </div>
                  <p id={webhookHelpId} className="text-xs text-muted-foreground">
                    An older way to post to one channel. Linked channels above are preferred.
                  </p>
                  <input
                    id="slackWebhookUrl"
                    name="slackWebhookUrl"
                    inputMode="url"
                    autoComplete="off"
                    aria-describedby={webhookHelpId}
                    onChange={event => {
                      setWebhookFieldEdited(true);
                      setSlackWebhookTyped(Boolean(event.currentTarget.value.trim()));
                    }}
                    placeholder={
                      slackWebhookConfigured
                        ? 'Configured. Enter a new URL to replace it.'
                        : 'https://hooks.slack.com/services/...'
                    }
                    className={cn(fieldClass, 'font-mono')}
                  />
                  {slackWebhookConfigured && (
                    <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-muted-foreground sm:min-h-0">
                      <NativeCheckbox
                        name="clearSlackWebhookUrl"
                        value="true"
                        onChange={() => setWebhookFieldEdited(true)}
                      />
                      <span>Remove the stored webhook on save. The URL is never shown again.</span>
                    </label>
                  )}
                </div>
              </>
            )}
          </SettingsSection>
        )}

        {channels.includes('MICROSOFT_TEAMS') && (
          <TeamsChannelsSection serviceId={serviceId} adoptRevision={adoptRevision} />
        )}

        <div className="flex flex-col-reverse gap-3 rounded-xl border border-border/90 bg-card px-4 py-3.5 shadow-2xs sm:flex-row sm:items-center sm:justify-between md:px-6">
          <p
            role="status"
            aria-live="polite"
            className={cn(
              'text-xs',
              unsaved ? 'font-medium text-foreground' : 'text-muted-foreground'
            )}
          >
            {unsaved ? 'You have unsaved changes.' : 'Notification preferences saved.'}
          </p>
          <Button type="submit" className="w-full sm:w-auto">
            Save notifications
          </Button>
        </div>
      </form>

      <ConfirmDialog
        isOpen={confirmSlackRemoval}
        title="Turn off Slack?"
        message="This removes the Slack webhook URL and channel and disables every linked Slack destination. You will need to re-link them by hand."
        confirmText="Turn off Slack"
        cancelText="Cancel"
        onCancel={() => setConfirmSlackRemoval(false)}
        onConfirm={() => {
          setConfirmSlackRemoval(false);
          // requestSubmit re-runs onSubmit synchronously; the flag lets it through once.
          slackRemovalConfirmed.current = true;
          formRef.current?.requestSubmit();
          slackRemovalConfirmed.current = false;
        }}
      />
    </div>
  );
}
