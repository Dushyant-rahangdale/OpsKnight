'use client';

import { useState } from 'react';
import { Switch } from '@/components/ui/shadcn/switch';
import { toggleIntegrationStatus } from '@/app/(app)/services/actions';
import { notify } from '@/lib/toast';
import { Badge } from '@/components/ui/shadcn/badge';

interface IntegrationStatusToggleProps {
  integrationId: string;
  serviceId: string;
  initialEnabled: boolean;
  canManage: boolean;
  /** Used for the switch's accessible name, e.g. "Enable Datadog". */
  integrationName?: string;
}

export default function IntegrationStatusToggle({
  integrationId,
  serviceId,
  initialEnabled,
  canManage,
  integrationName,
}: IntegrationStatusToggleProps) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [loading, setLoading] = useState(false);

  const handleToggle = async (checked: boolean) => {
    if (!canManage) return;

    setLoading(true);
    // Optimistic update
    setEnabled(checked);

    try {
      await toggleIntegrationStatus(integrationId, serviceId, checked);
      if (checked) notify.success('Integration enabled');
      else notify.info('Integration disabled');
    } catch (error) {
      // Revert on error
      setEnabled(!checked);
      notify.error('Failed to update status');
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      {canManage && (
        <Switch
          checked={enabled}
          onCheckedChange={handleToggle}
          disabled={loading}
          aria-label={`Enable ${integrationName ?? 'integration'}`}
          className="data-[state=checked]:bg-status-ok"
        />
      )}
      <Badge variant={enabled ? 'success' : 'secondary'} size="xs">
        {enabled ? 'Active' : 'Disabled'}
      </Badge>
    </div>
  );
}
