'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import Link from 'next/link';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { Lightbulb, Loader2, Server, Zap } from 'lucide-react';
import EscalationPolicyCombobox from '@/components/service/EscalationPolicyCombobox';
import { HeroCreateSheet, useCreateParamState } from '@/components/patterns/CreateSheet';

type CreateServiceFormProps = {
  teams: Array<{ id: string; name: string }>;
  policies: Array<{ id: string; name: string }>;
  createAction: (formData: FormData) => void;
  defaultOpen?: boolean;
};

function SubmitServiceButton({ onSettled }: { onSettled: () => void }) {
  const { pending } = useFormStatus();
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending) {
      onSettled();
    }
    wasPending.current = pending;
  }, [pending, onSettled]);

  return (
    <Button type="submit" disabled={pending} className="gap-2 font-medium shadow-2xs">
      {pending ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Creating...
        </>
      ) : (
        <>
          <Zap className="h-4 w-4" />
          Create Service
        </>
      )}
    </Button>
  );
}

export default function CreateServiceForm({
  teams,
  policies,
  createAction,
  defaultOpen = false,
}: CreateServiceFormProps) {
  const [open, onOpenChange] = useCreateParamState(defaultOpen);
  const [teamId, setTeamId] = useState('');
  const [slaTier, setSlaTier] = useState('');
  const [escalationPolicyId, setEscalationPolicyId] = useState('');

  return (
    <HeroCreateSheet
      open={open}
      onOpenChange={onOpenChange}
      triggerLabel="New service"
      title="Create New Service"
      description="Register a service to route incidents, assign an escalation policy, and track reliability."
      icon={<Server className="h-5 w-5" />}
    >
      <form action={createAction} className="flex min-h-0 flex-1 flex-col">
        <input type="hidden" name="teamId" value={teamId === 'unassigned' ? '' : teamId} />
        <input type="hidden" name="slaTier" value={slaTier} />
        <input
          type="hidden"
          name="escalationPolicyId"
          value={escalationPolicyId === 'none' ? '' : escalationPolicyId}
        />

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <div className="space-y-1.5">
            <Label htmlFor="name">
              Service Name <span className="text-destructive">*</span>
            </Label>
            <Input id="name" name="name" required placeholder="e.g. API Gateway" />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="teamId">Owner Team</Label>
            <Select value={teamId} onValueChange={setTeamId}>
              <SelectTrigger id="teamId">
                <SelectValue placeholder="Unassigned" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unassigned">Unassigned</SelectItem>
                {teams.map(team => (
                  <SelectItem key={team.id} value={team.id}>
                    {team.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="description">Description</Label>
            <Input
              id="description"
              name="description"
              placeholder="Brief description of the service"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="region">Region</Label>
            <Input
              id="region"
              name="region"
              list="regions-list"
              placeholder="Select or enter region"
            />
            <datalist id="regions-list">
              <option value="Global" />
              <option value="US" />
              <option value="US-East (N. Virginia)" />
              <option value="US-East (Ohio)" />
              <option value="US-West (Oregon)" />
              <option value="US-West (N. California)" />
              <option value="US-Central" />
              <option value="CA (Canada)" />
              <option value="EU" />
              <option value="EU-West (Ireland)" />
              <option value="EU-West (London)" />
              <option value="EU-West (Paris)" />
              <option value="EU-Central (Frankfurt)" />
              <option value="EU-North (Stockholm)" />
              <option value="EU-South (Milan)" />
              <option value="APAC" />
              <option value="Asia Pacific (Tokyo)" />
              <option value="Asia Pacific (Singapore)" />
              <option value="Asia Pacific (Sydney)" />
              <option value="Asia Pacific (Seoul)" />
              <option value="Asia Pacific (Mumbai)" />
              <option value="Asia Pacific (Hong Kong)" />
              <option value="SA (South America)" />
              <option value="SA-East (Sao Paulo)" />
              <option value="ME (Middle East)" />
              <option value="AF (Africa)" />
            </datalist>
            <p className="text-xs text-muted-foreground">
              Optional. Used to display impacted regions.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="slaTier">Service Tier</Label>
            <Select value={slaTier} onValueChange={setSlaTier}>
              <SelectTrigger id="slaTier">
                <SelectValue placeholder="Select Tier" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Platinum">Platinum (99.99%)</SelectItem>
                <SelectItem value="Gold">Gold (99.9%)</SelectItem>
                <SelectItem value="Silver">Silver (99.5%)</SelectItem>
                <SelectItem value="Bronze">Bronze (99.0%)</SelectItem>
                <SelectItem value="Internal">Internal (Best Effort)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Informational availability tier. Does not control incident response SLA.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="createServiceEscalationPolicyId" className="flex items-center gap-2">
              Escalation Policy
              <span
                className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-muted text-2xs font-bold text-muted-foreground cursor-help"
                title="Defines who gets notified when incidents occur"
              >
                ?
              </span>
            </Label>
            <EscalationPolicyCombobox
              policies={policies}
              value={escalationPolicyId}
              onChange={setEscalationPolicyId}
              id="createServiceEscalationPolicyId"
              name=""
              placeholder="No escalation policy"
            />
            <div className="text-xs text-muted-foreground">
              <Link href="/policies" className="font-medium text-primary hover:underline">
                Manage policies
              </Link>
            </div>
          </div>

          <Alert className="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
            <Lightbulb className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <AlertTitle className="font-semibold text-amber-800 dark:text-amber-300">
              Pro Tip: Notifications
            </AlertTitle>
            <AlertDescription className="mt-1 text-xs text-amber-800/90 dark:text-amber-300">
              Once created, open service settings to configure Slack, Microsoft Teams, and webhook
              notifications.
            </AlertDescription>
          </Alert>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-border bg-muted/30 px-6 py-4">
          <Button variant="ghost" onClick={() => onOpenChange(false)} type="button">
            Cancel
          </Button>
          <SubmitServiceButton onSettled={() => onOpenChange(false)} />
        </div>
      </form>
    </HeroCreateSheet>
  );
}
