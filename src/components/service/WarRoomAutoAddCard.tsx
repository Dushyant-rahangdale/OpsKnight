'use client';

import { useEffect, useId, useState, useTransition } from 'react';
import { Users } from 'lucide-react';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { NativeCheckbox } from '@/components/ui/NativeCheckbox';
import { NativeSelect } from '@/components/automation/authoring/primitives';
import {
  searchWarRoomAutoAddPeople,
  updateServiceWarRoomAutoAdd,
} from '@/app/(app)/services/actions';
import { notify } from '@/lib/toast';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { InlineNotice } from '@/components/ui/InlineNotice';

type Person = { id: string; name: string | null; email: string };

export type WarRoomAutoAddCardProps = {
  serviceId: string;
  teamName: string | null;
  initialTeam: 'NONE' | 'MANAGERS' | 'ALL';
  initialUserIds: string[];
  /** The people already chosen plus a first page of suggestions. */
  people: Person[];
  canManage: boolean;
};

/** Always add chosen people to this service's war rooms: its team (all or managers) and anyone else. */
export default function WarRoomAutoAddCard({
  serviceId,
  teamName,
  initialTeam,
  initialUserIds,
  people,
  canManage,
}: WarRoomAutoAddCardProps) {
  const searchId = useId();
  const noTeamHintId = useId();
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<{ error?: string | null } | undefined>();
  const [team, setTeam] = useState(initialTeam);
  const [chosen, setChosen] = useState(() => new Set(initialUserIds));
  const [filter, setFilter] = useState('');

  const [known, setKnown] = useState<Map<string, Person>>(
    () => new Map(people.map(person => [person.id, person]))
  );
  const [results, setResults] = useState<Person[]>([
    ...new Map(people.map(p => [p.id, p])).values(),
  ]);
  // Search the whole directory on the server, so nobody is out of reach in a large workspace.
  useEffect(() => {
    if (!canManage) return;
    let live = true;
    const timer = setTimeout(() => {
      searchWarRoomAutoAddPeople(serviceId, filter)
        .then(found => {
          if (!live) return;
          setResults(found);
          setKnown(prev => new Map([...prev, ...found.map(p => [p.id, p] as const)]));
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [filter, serviceId, canManage]);
  // Chosen people stay visible (and removable) whatever the search shows.
  const shown = [
    ...[...chosen].map(id => known.get(id) ?? { id, name: null, email: id }),
    ...results.filter(person => !chosen.has(person.id)),
  ];
  const toggle = (id: string) =>
    setChosen(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <form
      // Not `action=`: React resets a form after an action, which blanked the fields until a reload.
      onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(async () => {
          const result = await updateServiceWarRoomAutoAdd(undefined, data);
          setState(result);
          if (result.success) {
            notify.success('War room people saved.');
            // Show exactly what was saved, dropping anyone the server refused.
            if (result.userIds) setChosen(new Set(result.userIds));
          }
        });
      }}
    >
      <input type="hidden" name="serviceId" value={serviceId} />
      {[...chosen].map(id => (
        <input key={id} type="hidden" name="userIds" value={id} />
      ))}
      <SettingsSection
        title="Always add to the war room"
        icon={<Users className="h-4 w-4" />}
        badge={
          chosen.size > 0 ? (
            <Badge variant="info" size="xs" className="tabular-nums">
              {chosen.size} selected
            </Badge>
          ) : undefined
        }
        description="These people join every new war room for this service, on top of the assignee, role holders and on-call. Their account email must match their Slack or Teams account."
        contentClassName="space-y-4 py-4"
        footer={
          canManage ? (
            <div className="flex justify-end">
              <Button
                type="submit"
                className="w-full sm:w-auto"
                disabled={pending || chosen.size > 25}
              >
                {pending ? 'Saving…' : 'Save'}
              </Button>
            </div>
          ) : undefined
        }
      >
        <div className="space-y-1.5">
          <Label htmlFor="warRoomAutoAddTeam">{teamName ? `Team: ${teamName}` : 'Team'}</Label>
          <NativeSelect
            id="warRoomAutoAddTeam"
            name="warRoomAutoAddTeam"
            value={team}
            disabled={!canManage || !teamName}
            aria-describedby={teamName ? undefined : noTeamHintId}
            onChange={e => setTeam(e.target.value as typeof team)}
          >
            <option value="NONE">Nobody from the team</option>
            <option value="MANAGERS">Team owners and admins</option>
            <option value="ALL">Everyone on the team</option>
          </NativeSelect>
          {!teamName && (
            <p id={noTeamHintId} className="text-xs text-muted-foreground">
              This service has no team; you can still add people below.
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={searchId}>Other people</Label>
          <p id={`${searchId}-hint`} className="text-xs text-muted-foreground">
            Up to 25 people from anywhere in the workspace, not only the team.
          </p>
          <Input
            id={searchId}
            type="search"
            aria-describedby={`${searchId}-hint`}
            placeholder="Search by name or email"
            value={filter}
            onChange={e => setFilter(e.target.value)}
            disabled={!canManage}
          />
          <fieldset className="max-h-60 overflow-auto rounded-lg border border-border/80 bg-muted/10">
            <legend className="sr-only">People to add</legend>
            <ul className="divide-y divide-border/80">
              {shown.map(p => (
                <li key={p.id}>
                  <label className="flex min-h-10 cursor-pointer items-center gap-3 px-3.5 py-2.5 text-sm transition-colors hover:bg-muted/40 has-[input:checked]:bg-primary/[0.05]">
                    <NativeCheckbox
                      checked={chosen.has(p.id)}
                      onChange={() => toggle(p.id)}
                      disabled={!canManage}
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">
                        {p.name || p.email}
                      </span>
                      {p.name && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {p.email}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {shown.length === 0 && (
              <p className="px-3 py-3 text-sm text-muted-foreground">No match.</p>
            )}
          </fieldset>
          <p
            role="status"
            className={
              chosen.size > 25 ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'
            }
          >
            {chosen.size} selected{chosen.size > 25 ? ' (the most is 25)' : ''}
          </p>
        </div>
        {state?.error && <InlineNotice tone="error">{state.error}</InlineNotice>}
      </SettingsSection>
    </form>
  );
}
