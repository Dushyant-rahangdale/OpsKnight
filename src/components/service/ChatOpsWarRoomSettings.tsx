'use client';

import { useActionState, useEffect, useMemo, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { MessageSquare } from 'lucide-react';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { SlackLogo, MicrosoftTeamsLogo } from '@/components/common/BrandLogos';
import { NativeCheckbox } from '@/components/ui/NativeCheckbox';
import { updateServiceChatOpsSettings } from '@/app/(app)/services/actions';
import { notify } from '@/lib/toast';
import type { WarRoomProviderSet, ServiceWarRoomPolicy } from '@/lib/incident-collaboration/types';
import { NativeSelect } from '@/components/automation/authoring/primitives';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { InlineNotice } from '@/components/ui/InlineNotice';
import ChoiceCards from '@/components/ui/ChoiceCards';

const VIDEO_BRIDGE_OPTIONS = [
  { value: 'INHERIT', label: 'Use workspace default' },
  { value: 'MICROSOFT_TEAMS', label: 'Microsoft Teams meeting' },
  { value: 'JITSI', label: 'Jitsi Meet' },
  { value: 'ZOOM', label: 'Zoom' },
  { value: 'GOOGLE_MEET', label: 'Google Meet' },
  { value: 'NONE', label: 'None' },
];

export type ChatOpsWarRoomSettingsProps = {
  serviceId: string;
  autoCreateWarRoom: boolean;
  warRoomVideoBridge: string | null;
  warRoomCustomBridgeUrl: string | null;
  chatOpsEnabled: boolean;
  canManage: boolean;
  globalDefaultProviders?: WarRoomProviderSet;
  servicePolicy?: ServiceWarRoomPolicy;
  slackDestination?: {
    configured: boolean;
    channelOrWorkspace?: string | null;
  };
  teamsDestination?: {
    configured: boolean;
    teamOrChannelName?: string | null;
  };
};

function SubmitButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      className="w-full sm:w-auto"
      loading={pending}
      disabled={disabled || pending}
    >
      Save ChatOps settings
    </Button>
  );
}

export default function ChatOpsWarRoomSettings({
  serviceId,
  autoCreateWarRoom,
  warRoomVideoBridge,
  warRoomCustomBridgeUrl,
  chatOpsEnabled,
  canManage,
  globalDefaultProviders = ['SLACK', 'MICROSOFT_TEAMS'],
  servicePolicy,
  slackDestination,
  teamsDestination,
}: ChatOpsWarRoomSettingsProps) {
  const [state, formAction] = useActionState(updateServiceChatOpsSettings, {
    error: null,
    success: false,
  });

  const globalDefaultSummary = useMemo(() => {
    const hasSlack = globalDefaultProviders.includes('SLACK');
    const hasTeams = globalDefaultProviders.includes('MICROSOFT_TEAMS');
    if (hasSlack && hasTeams) return 'Both';
    if (hasSlack) return 'Slack';
    if (hasTeams) return 'Microsoft Teams';
    return 'Both';
  }, [globalDefaultProviders]);

  const initialProviderMode = useMemo(() => {
    if (servicePolicy) {
      if (!servicePolicy.warRoomsEnabled) return 'DISABLED';
      if (servicePolicy.serviceProviders === null) return 'INHERIT';
      if (
        servicePolicy.serviceProviders.includes('SLACK') &&
        servicePolicy.serviceProviders.includes('MICROSOFT_TEAMS')
      ) {
        return 'BOTH';
      }
      if (servicePolicy.serviceProviders.includes('SLACK')) return 'SLACK';
      if (servicePolicy.serviceProviders.includes('MICROSOFT_TEAMS')) return 'MICROSOFT_TEAMS';
      if (servicePolicy.serviceProviders.length === 0) return 'DISABLED';
    }
    // Default for services: DISABLED (enabling is on user discretion)
    return autoCreateWarRoom ? 'INHERIT' : 'DISABLED';
  }, [servicePolicy, autoCreateWarRoom]);

  const [providerMode, setProviderMode] = useState<string>(initialProviderMode);
  const [warRoomsEnabled, setWarRoomsEnabled] = useState<boolean>(
    servicePolicy ? servicePolicy.warRoomsEnabled : autoCreateWarRoom
  );

  useEffect(() => {
    if (state?.success) {
      notify.success('ChatOps settings saved', { id: `service:${serviceId}:chatops:save` });
    }
    // Errors render as a persistent inline Alert below (field-level recovery context).
    // Do not also toast the same text — one semantic notification per event.
  }, [state, serviceId]);

  const PROVIDER_OPTIONS = [
    {
      value: 'INHERIT',
      label: `Use global default (${globalDefaultSummary})`,
      description: 'Follow the workspace default.',
    },
    {
      value: 'SLACK',
      label: 'Slack',
      description: 'Open a Slack channel.',
    },
    {
      value: 'MICROSOFT_TEAMS',
      label: 'Microsoft Teams',
      description: 'Open a Teams channel.',
    },
    {
      value: 'BOTH',
      label: 'Both',
      description: 'Open a Slack and a Teams channel.',
    },
    {
      value: 'DISABLED',
      label: 'Disabled',
      description: 'Do not create war rooms for this service.',
    },
  ];

  const destinations = [
    {
      key: 'slack',
      name: 'Slack',
      logo: <SlackLogo className="h-4 w-4 shrink-0" />,
      configured: Boolean(slackDestination?.configured),
      detail: slackDestination?.configured
        ? slackDestination.channelOrWorkspace || 'Workspace bot connected'
        : 'No channel set up',
    },
    {
      key: 'teams',
      name: 'Microsoft Teams',
      logo: <MicrosoftTeamsLogo className="h-4 w-4 shrink-0" />,
      configured: Boolean(teamsDestination?.configured),
      detail: teamsDestination?.configured
        ? teamsDestination.teamOrChannelName || 'Channel linked'
        : 'No channel linked',
    },
  ];

  return (
    <form action={formAction}>
      <input type="hidden" name="serviceId" value={serviceId} />
      <input type="hidden" name="warRoomsEnabled" value={warRoomsEnabled ? 'true' : 'false'} />
      <SettingsSection
        title="ChatOps & war room"
        icon={<MessageSquare className="h-4 w-4" />}
        description="Open a dedicated chat channel and video bridge for this service's incidents."
        action={
          <Badge variant={chatOpsEnabled ? 'success' : 'secondary'} size="xs">
            {chatOpsEnabled ? 'ChatOps enabled' : 'ChatOps not configured'}
          </Badge>
        }
        contentClassName="space-y-6 py-4"
        footer={
          canManage ? (
            <div className="flex justify-end">
              <SubmitButton disabled={!canManage} />
            </div>
          ) : undefined
        }
      >
        {state?.error && <InlineNotice tone="error">{state.error}</InlineNotice>}

        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">Chat destinations</h3>
          <ul className="grid gap-3 sm:grid-cols-2">
            {destinations.map(dest => (
              <li
                key={dest.key}
                className="flex min-w-0 items-center gap-3 rounded-lg border border-border/80 bg-muted/15 px-3.5 py-3"
              >
                {dest.logo}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">{dest.name}</p>
                  <p className="truncate text-xs text-muted-foreground" title={dest.detail}>
                    {dest.detail}
                  </p>
                </div>
                <Badge variant={dest.configured ? 'success' : 'outline'} size="xs">
                  {dest.configured ? 'Ready' : 'Not set up'}
                </Badge>
              </li>
            ))}
          </ul>
        </div>

        <ChoiceCards
          name="providerMode"
          legend="War room provider"
          columns={3}
          value={providerMode}
          disabled={!canManage}
          onChange={value => {
            if (!canManage) return;
            setProviderMode(value);
            setWarRoomsEnabled(value !== 'DISABLED');
          }}
          choices={PROVIDER_OPTIONS.map(opt => ({
            value: opt.value,
            title: opt.label,
            body: opt.description,
          }))}
        />

        <div className="space-y-4">
          <label className="flex min-h-10 cursor-pointer items-start gap-3 rounded-xl border border-border/80 bg-card p-3.5 transition-all hover:border-foreground/25 hover:bg-muted/25 has-[input:checked]:border-primary/60 has-[input:checked]:bg-primary/[0.04] has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-60">
            <NativeCheckbox
              name="autoCreateWarRoom"
              defaultChecked={servicePolicy?.autoCreate ?? autoCreateWarRoom}
              disabled={!canManage || providerMode === 'DISABLED'}
              aria-describedby="autoCreateWarRoom-hint"
              className="mt-0.5"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">
                Auto-create war room
              </span>
              <span id="autoCreateWarRoom-hint" className="block text-xs text-muted-foreground">
                Open a channel and video bridge as soon as an incident starts.
              </span>
            </span>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="warRoomVideoBridge">Override video bridge</Label>
              <NativeSelect
                id="warRoomVideoBridge"
                name="warRoomVideoBridge"
                defaultValue={warRoomVideoBridge ?? 'INHERIT'}
                disabled={!canManage}
              >
                {VIDEO_BRIDGE_OPTIONS.map(option => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="warRoomCustomBridgeUrl">Custom bridge URL</Label>
              <Input
                id="warRoomCustomBridgeUrl"
                name="warRoomCustomBridgeUrl"
                defaultValue={warRoomCustomBridgeUrl ?? ''}
                placeholder="https://meet.company.com/{incidentId}"
                disabled={!canManage}
                aria-describedby="warRoomCustomBridgeUrl-hint"
                className="font-mono"
              />
              <p id="warRoomCustomBridgeUrl-hint" className="text-xs text-muted-foreground">
                Use <code className="rounded bg-muted px-1">{'{incidentId}'}</code> to insert the
                incident ID.
              </p>
            </div>
          </div>
        </div>
      </SettingsSection>
    </form>
  );
}
