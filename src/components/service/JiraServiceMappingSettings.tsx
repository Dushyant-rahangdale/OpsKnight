'use client';

import { useActionState, useEffect } from 'react';
import { useFormStatus } from 'react-dom';
import { saveJiraServiceMapping } from '@/app/(app)/services/actions';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Badge } from '@/components/ui/shadcn/badge';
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

const checkboxClass = 'mt-0.5 h-4 w-4 shrink-0 accent-primary disabled:cursor-not-allowed';
const optionRow =
  'flex min-h-10 cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[input:disabled]:cursor-not-allowed has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring';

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
            <input
              type="checkbox"
              name="autoCreateIncidentIssue"
              defaultChecked={mapping?.autoCreateIncidentIssue ?? false}
              disabled={!canManage}
              className={checkboxClass}
            />
            <span className="text-sm font-medium text-foreground">
              Auto-create Jira issues for new incidents
            </span>
          </label>
          <label className={optionRow}>
            <input
              type="checkbox"
              name="syncEnabled"
              defaultChecked={mapping?.syncEnabled ?? true}
              disabled={!canManage}
              className={checkboxClass}
            />
            <span className="text-sm font-medium text-foreground">Sync Jira status</span>
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-foreground">
            Auto-create for these incident urgencies
          </legend>
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            {URGENCY_OPTIONS.map(option => (
              <label
                key={option.value}
                className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-foreground has-[input:disabled]:cursor-not-allowed sm:min-h-8"
              >
                <input
                  type="checkbox"
                  name="autoCreateIncidentUrgencies"
                  value={option.value}
                  defaultChecked={selectedAutoCreateUrgencies.includes(option.value)}
                  disabled={!canManage}
                  className="h-4 w-4 shrink-0 accent-primary disabled:cursor-not-allowed"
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
