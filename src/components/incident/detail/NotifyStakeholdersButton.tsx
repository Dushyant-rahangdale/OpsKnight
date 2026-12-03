'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { Megaphone, Sparkles } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/shadcn/dialog';
import { Button } from '@/components/ui/shadcn/button';
import { Label } from '@/components/ui/shadcn/label';
import { Textarea } from '@/components/ui/shadcn/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { notify } from '@/lib/toast';
import {
  notifyStakeholdersAction,
  previewStakeholderRecipientsAction,
} from '@/app/(app)/incidents/[id]/stakeholder-actions';
import {
  stakeholderDraftAction,
  stakeholderDraftAvailableAction,
} from '@/app/(app)/incidents/[id]/stakeholder-draft-actions';

const PHASES = [
  {
    value: 'investigating',
    label: 'Investigating',
    template: 'We are aware of a problem affecting {services} and are investigating.',
  },
  {
    value: 'identified',
    label: 'Identified',
    template:
      'We have found the cause of the problem affecting {services} and are working on a fix.',
  },
  {
    value: 'monitoring',
    label: 'Monitoring',
    template: 'A fix is in place for {services}. We are watching to confirm it holds.',
  },
  {
    value: 'resolved',
    label: 'Resolved',
    template: '{services} {verb} working normally again.',
  },
] as const;

type Phase = (typeof PHASES)[number]['value'];

function templateFor(phase: Phase, names: string[]) {
  const services =
    names.length > 2 ? `${names.slice(0, 2).join(', ')} and others` : names.join(' and ');
  return (
    PHASES.find(item => item.value === phase)!
      // Function replacers: a service name with `$&` or `$1` must stay literal.
      .template.replace('{services}', () => services)
      .replace('{verb}', () => (names.length > 1 ? 'are' : 'is'))
  );
}

/** The stage that matches where the incident is: resolved, acknowledged (identified) or still open. */
export function phaseForIncidentStatus(status: string | undefined): Phase {
  return status === 'RESOLVED'
    ? 'resolved'
    : status === 'ACKNOWLEDGED'
      ? 'identified'
      : 'investigating';
}

/** Sends a templated business-impact update to followers and subscribed teams. Never pages. */
export default function NotifyStakeholdersButton({
  incidentId,
  businessServices,
  incidentStatus,
}: {
  incidentId: string;
  businessServices: Array<{ id: string; name: string }>;
  /** Picks the default stage. */
  incidentStatus?: string;
}) {
  const names = businessServices.map(service => service.name);
  const initialPhase = phaseForIncidentStatus(incidentStatus);
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>(initialPhase);
  const [message, setMessage] = useState(() => templateFor(initialPhase, names));
  const [error, setError] = useState<string | null>(null);
  // A stage picked while the message holds the person's own words waits for "Replace".
  const [proposed, setProposed] = useState<Phase | null>(null);
  const [recipients, setRecipients] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  // "Draft with AI": shown only when the small helpers are on; the draft only fills the box.
  const [aiAvailable, setAiAvailable] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
  // Bumped on every open and stage change: a draft that comes back after either is dropped, never applied.
  const draftRun = useRef(0);
  const ids = businessServices.map(service => service.id).join(',');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    previewStakeholderRecipientsAction(incidentId, ids ? ids.split(',') : [])
      .then(result => {
        if (!cancelled && result.ok) setRecipients(result.recipientCount);
      })
      .catch(() => undefined);
    stakeholderDraftAvailableAction()
      .then(available => {
        if (!cancelled) setAiAvailable(available);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, incidentId, ids]);

  // Reseed on every open: the linked services may have changed since the last time, and an old error is not news.
  const onOpenChange = (next: boolean) => {
    draftRun.current += 1;
    setDrafting(false);
    if (next) {
      setPhase(initialPhase);
      setMessage(templateFor(initialPhase, names));
      setError(null);
      setProposed(null);
      setRecipients(null);
      setAiNote(null);
    }
    setOpen(next);
  };
  const edited = message.trim() !== templateFor(phase, names).trim();

  const draftWithAi = () => {
    const run = ++draftRun.current;
    setDrafting(true);
    setAiNote(null);
    stakeholderDraftAction(incidentId, phase, message)
      .catch(() => null)
      .then(draft => {
        if (run !== draftRun.current) return;
        if (draft) setMessage(draft);
        setAiNote(
          draft
            ? 'Drafted by AI from the template and this incident’s business impact. Check it before sending.'
            : 'No AI draft is available right now. The message is unchanged.'
        );
      })
      .finally(() => {
        if (run === draftRun.current) setDrafting(false);
      });
  };

  const send = () =>
    startTransition(async () => {
      setError(null);
      const result = await notifyStakeholdersAction(incidentId, {
        phase,
        message,
        // Send exactly the services the dialog lists; the server rejects any that stopped being impacted.
        businessServiceIds: businessServices.map(service => service.id),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      notify.success(
        result.recipientCount
          ? `Update sent to ${result.recipientCount} ${result.recipientCount === 1 ? 'person' : 'people'}`
          : 'Nobody follows these business services yet'
      );
      setOpen(false);
    });

  if (!businessServices.length) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="gap-1.5">
          <Megaphone className="h-4 w-4" aria-hidden />
          Notify stakeholders
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Notify stakeholders</DialogTitle>
          <DialogDescription>
            Followers and subscribed teams of {names.join(', ')} get this by email and in the app.
            Nobody is paged.{' '}
            <span className="font-medium text-foreground tabular-nums" aria-live="polite">
              {recipients === null
                ? 'Counting recipients…'
                : recipients === 0
                  ? 'Nobody follows these business services yet.'
                  : `Up to ${recipients} ${recipients === 1 ? 'person' : 'people'} will get it.`}
            </span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="stakeholder-phase">Stage</Label>
            <Select
              value={phase}
              disabled={drafting}
              onValueChange={value => {
                setError(null);
                if (edited && value !== phase) {
                  setProposed(value as Phase);
                  return;
                }
                setPhase(value as Phase);
                setMessage(templateFor(value as Phase, names));
              }}
            >
              <SelectTrigger id="stakeholder-phase">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PHASES.map(item => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {proposed && (
            <div role="alert" className="space-y-2 rounded-md border px-3 py-2 text-sm">
              <p>
                You changed the message. Replace it with the{' '}
                {PHASES.find(item => item.value === proposed)!.label.toLowerCase()} template?
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setPhase(proposed);
                    setMessage(templateFor(proposed, names));
                    setProposed(null);
                  }}
                >
                  Replace message
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    // Take the stage, keep the person's words.
                    setPhase(proposed);
                    setProposed(null);
                  }}
                >
                  Keep my message
                </Button>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="stakeholder-message">Message</Label>
              {aiAvailable && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1.5 text-xs"
                  disabled={drafting || pending}
                  onClick={draftWithAi}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden />
                  {drafting ? 'Drafting…' : 'Draft with AI'}
                </Button>
              )}
            </div>
            <Textarea
              id="stakeholder-message"
              value={message}
              maxLength={2000}
              rows={4}
              readOnly={drafting}
              onChange={event => {
                setMessage(event.target.value);
                setError(null);
              }}
            />
            {aiNote && (
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {aiNote}
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={send} disabled={pending || drafting || !message.trim()}>
            {pending ? 'Sending…' : 'Send update'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
