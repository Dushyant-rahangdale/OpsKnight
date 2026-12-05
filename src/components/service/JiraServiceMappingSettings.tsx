'use client';

import { useActionState, useEffect } from 'react';
import { useFormStatus } from 'react-dom';
import { Ticket } from 'lucide-react';
import { saveJiraServiceMapping } from '@/app/(app)/services/actions';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Badge } from '@/components/ui/shadcn/badge';
import { NativeCheckbox } from '@/components/ui/NativeCheckbox';
import { notify } from '@/lib/toast';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { InlineNotice } from '@/components/ui/InlineNotice';

type JiraMapping = {
  projectKey: string;
  incidentIssueType: string;
  actionItemIssueType: string;
  defaultLabels: string[];
  defaultComponent: string | null;
  autoCreateIncidentIssue: boolean;
  autoCreateIncidentUrgencies: string[];
  syncEnabled: boolean;
} | null;

const URGENCY_OPTIONS = [
  { value: 'HIGH', label: 'High' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'LOW', label: 'Low' },
];

function SubmitButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      className="w-full sm:w-auto"
      loading={pending}
      disabled={disabled || pending}
    >
      Save Jira mapping
    </Button>
  );
}

const optionRow =
  'flex min-h-10 cursor-pointer items-start gap-3 rounded-xl border border-border/80 bg-card p-3.5 transition-all hover:border-foreground/25 hover:bg-muted/25 has-[input:checked]:border-primary/60 has-[input:checked]:bg-primary/[0.04] has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-60';

export default function JiraServiceMappingSettings({
  serviceId,
  mapping,
  jiraEnabled,
  canManage,
}: {
  serviceId: string;
  mapping: JiraMapping;
  jiraEnabled: boolean;
  canManage: boolean;
}) {
  const [state, formAction] = useActionState(saveJiraServiceMapping, {
    error: null,
    success: false,
  });

  useEffect(() => {
    if (state?.success) {
      notify.success('Jira mapping saved', { id: `service:${serviceId}:jira-mapping:save` });
    }
  }, [state, serviceId]);

  if (!jiraEnabled) return null;

  const selectedAutoCreateUrgencies =
    mapping && mapping.autoCreateIncidentUrgencies.length > 0
      ? mapping.autoCreateIncidentUrgencies
      : mapping
        ? URGENCY_OPTIONS.map(option => option.value)
        : ['HIGH'];

  return (
    <form action={formAction}>
      <input type="hidden" name="serviceId" value={serviceId} />
      <SettingsSection
        title="Jira mapping"
        icon={<Ticket className="h-4 w-4" />}
        description="Send this service's incidents and follow-up work to the right Jira project."
        action={
          <Badge variant="success" size="xs">
            Workspace connected
          </Badge>
        }
        contentClassName="space-y-6 py-4"
        footer={
          <div className="flex justify-end">
            <SubmitButton disabled={!canManage} />
          </div>
        }
      >
        {state?.error && <InlineNotice tone="error">{state.error}</InlineNotice>}

        <div className="grid gap-4 md:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="jira-project-key">Project key</Label>
            <Input
              id="jira-project-key"
              name="projectKey"
              defaultValue={mapping?.projectKey ?? ''}
              placeholder="OPS"
              disabled={!canManage}
              required
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="jira-component">Default component</Label>
            <Input
              id="jira-component"
              name="defaultComponent"
              defaultValue={mapping?.defaultComponent ?? ''}
              placeholder="API Platform"
              disabled={!canManage}
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="incident-issue-type">Incident issue type</Label>
            <Input
              id="incident-issue-type"
              name="incidentIssueType"
              defaultValue={mapping?.incidentIssueType ?? 'Bug'}
              disabled={!canManage}
              required
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="action-item-issue-type">Action item issue type</Label>
            <Input
              id="action-item-issue-type"
              name="actionItemIssueType"
              defaultValue={mapping?.actionItemIssueType ?? 'Task'}
              disabled={!canManage}
              required
            />
          </div>
          <div className="min-w-0 space-y-1.5 md:col-span-2">
            <Label htmlFor="jira-labels">Default labels</Label>
            <Input
              id="jira-labels"
              name="defaultLabels"
              defaultValue={mapping?.defaultLabels.join(', ') ?? 'opsknight'}
              placeholder="opsknight, incident-response"
              disabled={!canManage}
              aria-describedby="jira-labels-hint"
            />
            <p id="jira-labels-hint" className="text-xs text-muted-foreground">
              Separate labels with commas.
            </p>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <label className={optionRow}>
            <NativeCheckbox
              name="autoCreateIncidentIssue"
              defaultChecked={mapping?.autoCreateIncidentIssue ?? false}
              disabled={!canManage}
              className="mt-0.5"
            />
            <span className="text-sm font-medium text-foreground">
              Auto-create Jira issues for new incidents
            </span>
          </label>
          <label className={optionRow}>
            <NativeCheckbox
              name="syncEnabled"
              defaultChecked={mapping?.syncEnabled ?? true}
              disabled={!canManage}
              className="mt-0.5"
            />
            <span className="text-sm font-medium text-foreground">Sync Jira status</span>
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-foreground">
            Auto-create for these incident urgencies
          </legend>
          <div className="flex flex-wrap gap-3">
            {URGENCY_OPTIONS.map(option => (
              <label
                key={option.value}
                className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border/80 bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted/30 has-[input:checked]:border-primary/60 has-[input:checked]:bg-primary/[0.04] has-[input:disabled]:cursor-not-allowed sm:min-h-8"
              >
                <NativeCheckbox
                  name="autoCreateIncidentUrgencies"
                  value={option.value}
                  defaultChecked={selectedAutoCreateUrgencies.includes(option.value)}
                  disabled={!canManage}
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>
      </SettingsSection>
    </form>
  );
}
