'use client';

import { useEffect, useId, useState } from 'react';
import { Send } from 'lucide-react';
import { MicrosoftTeamsLogo } from '@/components/common/BrandLogos';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';

type TeamsOption = { id: string; displayName: string; description?: string | null };
type TeamsDestination = {
  id: string;
  teamName: string | null;
  channelName: string | null;
  tenantId: string;
  teamId: string;
  channelId: string;
  warRoomEnabled?: boolean;
};

const MAX_DESTINATIONS = 3;
const smallButton = 'h-10 sm:h-8';

/** Microsoft Teams channels linked to the service. Link, unlink and test write immediately. */
export default function TeamsChannelsSection({
  serviceId,
  adoptRevision,
}: {
  serviceId: string;
  /** Reads the service revision a destinations response reports, so the form's Save stays current. */
  adoptRevision: (response: unknown) => void;
}) {
  const teamSelectId = useId();
  const channelSelectId = useId();
  const [teams, setTeams] = useState<TeamsOption[]>([]);
  const [teamsChannels, setTeamsChannels] = useState<TeamsOption[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string>('');
  const [selectedTeamsChannelId, setSelectedTeamsChannelId] = useState<string>('');
  const [teamsLoading, setTeamsLoading] = useState(false);
  const [teamsChannelsLoading, setTeamsChannelsLoading] = useState(false);
  const [teamsError, setTeamsError] = useState<string | null>(null);
  const [teamsChannelsError, setTeamsChannelsError] = useState<string | null>(null);
  const [teamsLinking, setTeamsLinking] = useState(false);
  const [teamsLinkResult, setTeamsLinkResult] = useState<{
    status: 'success' | 'error';
    message: string;
  } | null>(null);
  const [existingTeamsDests, setExistingTeamsDests] = useState<TeamsDestination[]>([]);

  // Existing destinations + team discovery, fetched when Teams is turned on.
  useEffect(() => {
    fetch(`/api/microsoft-teams/destinations?serviceId=${encodeURIComponent(serviceId)}`)
      .then(r => r.json())
      .then(d => {
        adoptRevision(d);
        const dests = (d?.data?.destinations ??
          d?.destinations ??
          (d?.data?.destination
            ? [d.data.destination]
            : d?.destination
              ? [d.destination]
              : [])) as TeamsDestination[];
        if (Array.isArray(dests)) {
          setExistingTeamsDests(dests);
          if (dests.length > 0 && dests[0].teamId) {
            setSelectedTeamId(current => current || dests[0].teamId);
          }
        }
      })
      .catch(() => undefined);
    queueMicrotask(() => {
      setTeamsLoading(true);
      setTeamsError(null);
    });
    fetch(`/api/microsoft-teams/discovery/teams?serviceId=${encodeURIComponent(serviceId)}`)
      .then(async r => {
        const data = await r.json();
        if (!r.ok) throw new Error(data?.error || data?.data?.error || 'Failed to load Teams');
        return data;
      })
      .then(data => {
        const list = (data.teams ?? data.data?.teams ?? []) as TeamsOption[];
        setTeams(list);
      })
      .catch(err => setTeamsError(err instanceof Error ? err.message : String(err)))
      .finally(() => setTeamsLoading(false));
  }, [serviceId, adoptRevision]);

  useEffect(() => {
    if (!selectedTeamId) {
      queueMicrotask(() => {
        setTeamsChannels([]);
      });
      return;
    }
    queueMicrotask(() => {
      setTeamsChannelsLoading(true);
      setTeamsChannelsError(null);
    });
    fetch(
      `/api/microsoft-teams/discovery/channels?teamId=${encodeURIComponent(selectedTeamId)}&serviceId=${encodeURIComponent(serviceId)}`
    )
      .then(async r => {
        const data = await r.json();
        if (!r.ok) throw new Error(data?.error || data?.data?.error || 'Failed to load channels');
        return data;
      })
      .then(data => {
        const list = (data.channels ?? data.data?.channels ?? []) as TeamsOption[];
        setTeamsChannels(list);
      })
      .catch(err => setTeamsChannelsError(err instanceof Error ? err.message : String(err)))
      .finally(() => setTeamsChannelsLoading(false));
  }, [selectedTeamId, serviceId]);

  const reloadDestinations = async () => {
    const getRes = await fetch(
      `/api/microsoft-teams/destinations?serviceId=${encodeURIComponent(serviceId)}`
    );
    const getData = await getRes.json().catch(() => ({}));
    adoptRevision(getData);
    const nextDests = (getData?.data?.destinations ??
      getData?.destinations ??
      []) as TeamsDestination[];
    setExistingTeamsDests(nextDests);
  };

  const testDestination = async (dest: TeamsDestination) => {
    setTeamsLinking(true);
    try {
      const res = await fetch('/api/microsoft-teams/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destinationId: dest.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Test failed');
      setTeamsLinkResult({
        status: 'success',
        message: `Test card sent to ${dest.channelName ?? 'channel'}.`,
      });
    } catch (e) {
      setTeamsLinkResult({
        status: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTeamsLinking(false);
      setTimeout(() => setTeamsLinkResult(null), 3500);
    }
  };

  const unlinkDestination = async (dest: TeamsDestination) => {
    setTeamsLinking(true);
    try {
      const res = await fetch(
        `/api/microsoft-teams/destinations?serviceId=${encodeURIComponent(serviceId)}&destinationId=${encodeURIComponent(dest.id)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          typeof data?.error === 'string' ? data.error : 'Failed to unlink the Teams channel.'
        );
      }
      await reloadDestinations();
      setTeamsLinkResult({ status: 'success', message: 'Teams channel unlinked.' });
    } catch (e) {
      setTeamsLinkResult({
        status: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTeamsLinking(false);
      setTimeout(() => setTeamsLinkResult(null), 3000);
    }
  };

  const linkDestination = async () => {
    setTeamsLinking(true);
    setTeamsLinkResult(null);
    try {
      const teamName = teams.find(t => t.id === selectedTeamId)?.displayName ?? null;
      const channelName =
        teamsChannels.find(c => c.id === selectedTeamsChannelId)?.displayName ?? null;
      const inferredTenantId = existingTeamsDests[0]?.tenantId?.trim();
      const channelObj = teamsChannels.find(c => c.id === selectedTeamsChannelId);
      const resolvedChannelId = channelObj?.id ?? selectedTeamsChannelId;
      const payload: Record<string, unknown> = {
        serviceId,
        teamId: selectedTeamId,
        channelId: resolvedChannelId,
        channelName,
        teamName,
        warRoomEnabled: existingTeamsDests.length === 0,
      };
      if (inferredTenantId) payload.tenantId = inferredTenantId;
      const res = await fetch('/api/microsoft-teams/destinations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error || data?.data?.error || 'Failed to link Teams destination';
        throw new Error(msg);
      }
      await reloadDestinations();
      setSelectedTeamsChannelId('');
      setTeamsLinkResult({ status: 'success', message: 'Linked service to Teams channel.' });
    } catch (e) {
      setTeamsLinkResult({
        status: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTeamsLinking(false);
      setTimeout(() => setTeamsLinkResult(null), 4000);
    }
  };

  const atLimit = existingTeamsDests.length >= MAX_DESTINATIONS;
  const selectionAlreadyLinked = existingTeamsDests.some(
    d => d.teamId === selectedTeamId && d.channelId === selectedTeamsChannelId
  );

  return (
    <SettingsSection
      title="Microsoft Teams channels"
      icon={<MicrosoftTeamsLogo className="h-4 w-4" />}
      description="Post incident cards to up to 3 Teams channels. War rooms open in the first linked channel."
      action={
        <Badge variant={existingTeamsDests.length > 0 ? 'success' : 'secondary'} size="xs">
          {existingTeamsDests.length > 0
            ? `${existingTeamsDests.length} of ${MAX_DESTINATIONS} linked`
            : 'Not linked'}
        </Badge>
      }
      contentClassName="space-y-4 py-4"
    >
      {existingTeamsDests.length > 0 && (
        <ul
          aria-label="Linked Teams channels"
          className="divide-y divide-border rounded-md border border-border"
        >
          {existingTeamsDests.map(dest => (
            <li
              key={dest.id}
              className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 break-words text-sm text-foreground">
                  <span className="font-medium">{dest.teamName ?? dest.teamId}</span>
                  <span className="text-muted-foreground" aria-hidden="true">
                    {' / '}
                  </span>
                  <span className="sr-only"> channel </span>
                  <span className="font-medium">{dest.channelName ?? dest.channelId}</span>
                </span>
                {dest.warRoomEnabled && (
                  <Badge variant="info" size="xs">
                    War room
                  </Badge>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={smallButton}
                  disabled={teamsLinking}
                  aria-label={`Send a test card to ${dest.channelName ?? dest.channelId}`}
                  onClick={() => void testDestination(dest)}
                >
                  <Send aria-hidden="true" /> Test
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={`${smallButton} text-destructive hover:bg-destructive/10 hover:text-destructive`}
                  disabled={teamsLinking}
                  aria-label={`Unlink ${dest.channelName ?? dest.channelId}`}
                  onClick={() => void unlinkDestination(dest)}
                >
                  Unlink
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {atLimit ? (
        <p className="text-sm text-muted-foreground">
          {MAX_DESTINATIONS} channels are linked, the most allowed. Unlink one to add another.
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-medium text-foreground">
            {existingTeamsDests.length > 0 ? 'Add another channel' : 'Add a channel'}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={teamSelectId} className="text-xs text-muted-foreground">
                Team
              </label>
              {teamsLoading ? (
                <p role="status" className="flex h-10 items-center text-sm text-muted-foreground">
                  Loading teams…
                </p>
              ) : teamsError ? (
                <p role="alert" className="text-sm text-destructive">
                  {teamsError}
                </p>
              ) : teams.length === 0 ? (
                <p className="flex h-10 items-center text-sm text-muted-foreground">
                  No teams found.
                </p>
              ) : (
                <Select
                  value={selectedTeamId}
                  onValueChange={v => {
                    setSelectedTeamId(v);
                    setSelectedTeamsChannelId('');
                  }}
                >
                  <SelectTrigger id={teamSelectId} className="w-full">
                    <SelectValue placeholder="Choose a team" />
                  </SelectTrigger>
                  <SelectContent>
                    {teams.map(t => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.displayName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div className="min-w-0 space-y-1.5">
              <label htmlFor={channelSelectId} className="text-xs text-muted-foreground">
                Channel
              </label>
              {!selectedTeamId ? (
                <p className="flex h-10 items-center rounded-md border border-dashed border-border px-3 text-sm text-muted-foreground">
                  Choose a team first
                </p>
              ) : teamsChannelsLoading ? (
                <p role="status" className="flex h-10 items-center text-sm text-muted-foreground">
                  Loading channels…
                </p>
              ) : teamsChannelsError ? (
                <p role="alert" className="text-sm text-destructive">
                  {teamsChannelsError}
                </p>
              ) : teamsChannels.length === 0 ? (
                <p className="flex h-10 items-center text-sm text-muted-foreground">
                  No channels found.
                </p>
              ) : (
                <Select value={selectedTeamsChannelId} onValueChange={setSelectedTeamsChannelId}>
                  <SelectTrigger id={channelSelectId} className="w-full">
                    <SelectValue placeholder="Choose a channel" />
                  </SelectTrigger>
                  <SelectContent>
                    {teamsChannels.map(c => {
                      const isAlreadyLinked = existingTeamsDests.some(
                        d => d.teamId === selectedTeamId && d.channelId === c.id
                      );
                      return (
                        <SelectItem key={c.id} value={c.id} disabled={isAlreadyLinked}>
                          {c.displayName ? `${c.displayName} — ${c.id.slice(0, 8)}…` : c.id}
                          {isAlreadyLinked ? ' (already linked)' : ''}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              className={smallButton}
              loading={teamsLinking}
              disabled={
                !selectedTeamId || !selectedTeamsChannelId || selectionAlreadyLinked || teamsLinking
              }
              onClick={() => void linkDestination()}
            >
              Link channel
            </Button>
          </div>
        </div>
      )}

      {teamsLinkResult && (
        <InlineNotice tone={teamsLinkResult.status === 'success' ? 'success' : 'error'}>
          {teamsLinkResult.message}
        </InlineNotice>
      )}
    </SettingsSection>
  );
}
