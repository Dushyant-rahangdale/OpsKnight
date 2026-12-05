'use client';

import { useState, useTransition } from 'react';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { Globe, Loader2, Lock } from 'lucide-react';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import ChoiceCards from '@/components/ui/ChoiceCards';
import { updateServiceDefaultVisibility } from '@/app/(app)/services/actions';
import { notify } from '@/lib/toast';

const VISIBILITY_CHOICES = [
  {
    value: 'PUBLIC' as const,
    title: 'Public',
    body: 'Shown on status pages and customer updates by default.',
  },
  {
    value: 'PRIVATE' as const,
    title: 'Private',
    body: 'Internal only. Hidden from status pages until someone makes it public.',
  },
];

interface ServiceVisibilitySettingsProps {
  serviceId: string;
  defaultIncidentVisibility: 'PUBLIC' | 'PRIVATE';
  canManage: boolean;
}

export default function ServiceVisibilitySettings({
  serviceId,
  defaultIncidentVisibility: initialVisibility,
  canManage,
}: ServiceVisibilitySettingsProps) {
  const [selectedVisibility, setSelectedVisibility] = useState<'PUBLIC' | 'PRIVATE'>(
    initialVisibility || 'PUBLIC'
  );
  const [savedVisibility, setSavedVisibility] = useState<'PUBLIC' | 'PRIVATE'>(
    initialVisibility || 'PUBLIC'
  );
  const [isPending, startTransition] = useTransition();

  const isDirty = selectedVisibility !== savedVisibility;

  const handleSave = () => {
    if (!isDirty || !canManage || isPending) return;

    startTransition(async () => {
      try {
        await updateServiceDefaultVisibility(serviceId, selectedVisibility);
        setSavedVisibility(selectedVisibility);
        notify.success(
          `Default incident visibility updated to ${selectedVisibility === 'PUBLIC' ? 'Public' : 'Private'}`
        );
      } catch (error) {
        notify.error(
          error instanceof Error ? error.message : 'Failed to update visibility setting'
        );
      }
    });
  };

  return (
    <SettingsSection
      title="Default incident visibility"
      icon={
        savedVisibility === 'PUBLIC' ? <Globe className="h-4 w-4" /> : <Lock className="h-4 w-4" />
      }
      description="Whether new incidents on this service start public or private."
      action={
        <Badge variant={savedVisibility === 'PUBLIC' ? 'info' : 'secondary'} size="sm">
          {savedVisibility === 'PUBLIC' ? 'Default: Public' : 'Default: Private'}
        </Badge>
      }
      contentClassName="py-4"
      footer={
        canManage ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p
              role="status"
              className={
                isDirty ? 'text-xs font-medium text-foreground' : 'text-xs text-muted-foreground'
              }
            >
              {isDirty
                ? 'You have unsaved changes.'
                : 'Applies to new incidents, manual and from alerts.'}
            </p>
            <Button type="button" disabled={!isDirty || isPending} onClick={handleSave}>
              {isPending && <Loader2 aria-hidden="true" className="mr-1.5 h-4 w-4 animate-spin" />}
              {isPending ? 'Saving…' : 'Save visibility'}
            </Button>
          </div>
        ) : undefined
      }
    >
      <ChoiceCards
        name={`default-visibility-${serviceId}`}
        legend="Visibility for new incidents"
        columns={2}
        choices={VISIBILITY_CHOICES}
        value={selectedVisibility}
        onChange={setSelectedVisibility}
        disabled={!canManage || isPending}
      />
    </SettingsSection>
  );
}
