'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Badge } from '@/components/ui/shadcn/badge';
import { Loader2, Settings2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import EscalationPolicyCombobox from '@/components/service/EscalationPolicyCombobox';
import { NativeSelect } from '@/components/automation/authoring/primitives';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { SettingsRow } from '@/components/settings/layout/SettingsRow';
import ChoiceCards from '@/components/ui/ChoiceCards';

interface TeamOption {
  id: string;
  name: string;
}

interface PolicyOption {
  id: string;
  name: string;
  description?: string | null;
}

interface ServiceGeneralSettingsProps {
  service: {
    id: string;
    name: string;
    description: string | null;
    region: string | null;
    slaTier: string | null;
    teamId: string | null;
    escalationPolicyId: string | null;
  };
  teams: TeamOption[];
  policies: PolicyOption[];
  canManageService: boolean;
  action: (formData: FormData) => void | Promise<void>;
}

const SLA_TIERS = [
  { id: 'Platinum', subtitle: 'Mission critical', uptime: '99.99%', ackTarget: '15m Ack SLA' },
  { id: 'Gold', subtitle: 'Business critical', uptime: '99.9%', ackTarget: '30m Ack SLA' },
  { id: 'Silver', subtitle: 'Standard production', uptime: '99.5%', ackTarget: '1h Ack SLA' },
  { id: 'Bronze', subtitle: 'Non-critical', uptime: '99.0%', ackTarget: '4h Ack SLA' },
  {
    id: 'Internal',
    subtitle: 'Internal tools',
    uptime: 'Best effort',
    ackTarget: 'Standard queue',
  },
];

const TIER_CHOICES = SLA_TIERS.map(tier => ({
  value: tier.id,
  title: tier.id,
  body: (
    <>
      {tier.subtitle}
      <span className="mt-1 flex flex-wrap gap-x-2 text-xs">
        <span className="font-mono text-foreground">{tier.uptime}</span>
        <span>{tier.ackTarget}</span>
      </span>
    </>
  ),
}));

const REGION_SUGGESTIONS = ['us-east-1', 'us-west-2', 'eu-west-1', 'ap-southeast-1', 'global'];

export default function ServiceGeneralSettings({
  service,
  teams,
  policies,
  canManageService,
  action,
}: ServiceGeneralSettingsProps) {
  const [name, setName] = useState(service.name);
  const [description, setDescription] = useState(service.description || '');
  const [selectedTier, setSelectedTier] = useState<string>(service.slaTier || '');
  const [teamId, setTeamId] = useState(service.teamId || '');
  const [escalationPolicyId, setEscalationPolicyId] = useState(service.escalationPolicyId || '');
  const [region, setRegion] = useState(service.region || '');
  const [isPending, startTransition] = useTransition();

  const isDirty =
    name !== service.name ||
    description !== (service.description || '') ||
    selectedTier !== (service.slaTier || '') ||
    teamId !== (service.teamId || '') ||
    escalationPolicyId !== (service.escalationPolicyId || '') ||
    region !== (service.region || '');

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    // The form has no action attribute, so without this the browser does a native GET submit.
    e.preventDefault();
    if (!canManageService) return;
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      await action(formData);
    });
  };

  const disabled = !canManageService || isPending;

  return (
    <form onSubmit={handleSubmit}>
      <SettingsSection
        title="General"
        icon={<Settings2 className="h-4 w-4" />}
        description="Name, ownership, tier and default routing for this service."
        action={
          <Badge variant={selectedTier ? 'outline' : 'secondary'} size="sm">
            {selectedTier ? `${selectedTier} tier` : 'No tier set'}
          </Badge>
        }
        footer={
          canManageService ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p
                role="status"
                className={cn(
                  'text-xs',
                  isDirty ? 'font-medium text-foreground' : 'text-muted-foreground'
                )}
              >
                {isDirty ? 'You have unsaved changes.' : 'All changes saved.'}
              </p>
              <Button type="submit" disabled={!isDirty || isPending}>
                {isPending && (
                  <Loader2 aria-hidden="true" className="mr-1.5 h-4 w-4 animate-spin" />
                )}
                Save changes
              </Button>
            </div>
          ) : undefined
        }
      >
        <SettingsRow label="Service name" htmlFor="name" required>
          <Input
            id="name"
            name="name"
            value={name}
            onChange={e => setName(e.target.value)}
            required
            disabled={disabled}
            placeholder="e.g. auth-service"
          />
        </SettingsRow>

        <SettingsRow
          label="Description"
          htmlFor="description"
          description="What this service does and what it owns."
        >
          <Textarea
            id="description"
            name="description"
            value={description}
            onChange={e => setDescription(e.target.value)}
            rows={3}
            disabled={disabled}
            aria-describedby="description-description"
            placeholder="What critical components and flows does this service own?"
            className="resize-y"
          />
        </SettingsRow>

        <SettingsRow label="Owning team" htmlFor="teamId">
          <NativeSelect
            id="teamId"
            name="teamId"
            value={teamId}
            onChange={e => setTeamId(e.target.value)}
            disabled={disabled}
          >
            <option value="">No team</option>
            {teams.map(t => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </NativeSelect>
        </SettingsRow>

        <div className="space-y-2 border-b border-border py-4 md:py-5">
          <ChoiceCards
            name="slaTier"
            legend="Service tier"
            choices={TIER_CHOICES}
            value={selectedTier}
            onChange={setSelectedTier}
            disabled={disabled}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Sets response expectations and availability targets for this service.
            </p>
            {selectedTier && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedTier('')}
                disabled={disabled}
              >
                Clear tier
              </Button>
            )}
          </div>
        </div>

        <SettingsRow
          label="Default escalation policy"
          htmlFor="escalationPolicyId"
          description="Who gets paged when alerts for this service trigger."
        >
          <EscalationPolicyCombobox
            policies={policies}
            value={escalationPolicyId}
            onChange={setEscalationPolicyId}
            disabled={disabled}
          />
        </SettingsRow>

        <SettingsRow
          label="Primary region"
          htmlFor="region"
          description="Cloud region or data centre the service runs in."
        >
          <div className="w-full space-y-2">
            <Input
              id="region"
              name="region"
              value={region}
              onChange={e => setRegion(e.target.value)}
              disabled={disabled}
              aria-describedby="region-description"
              placeholder="e.g. us-east-1"
              className="font-mono"
            />
            <div role="group" aria-label="Suggested regions" className="flex flex-wrap gap-1.5">
              {REGION_SUGGESTIONS.map(reg => (
                <button
                  key={reg}
                  type="button"
                  disabled={disabled}
                  aria-pressed={region === reg}
                  onClick={() => setRegion(reg)}
                  className={cn(
                    'inline-flex min-h-10 items-center rounded-md border px-2.5 font-mono text-xs transition-colors sm:min-h-8',
                    'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
                    region === reg
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground'
                  )}
                >
                  {reg}
                </button>
              ))}
            </div>
          </div>
        </SettingsRow>
      </SettingsSection>
    </form>
  );
}
