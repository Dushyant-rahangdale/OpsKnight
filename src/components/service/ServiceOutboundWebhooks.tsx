import Link from 'next/link';
import { Webhook } from 'lucide-react';
import AddWebhookDialog from '@/components/service/AddWebhookDialog';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import EmptyState from '@/components/ui/EmptyState';

export type OutboundWebhookView = {
  id: string;
  name: string;
  type: string;
  url: string;
  enabled: boolean;
};

/** Outbound webhooks: incident events sent as JSON to the service's own HTTP endpoints. */
export default function ServiceOutboundWebhooks({
  serviceId,
  webhooks,
  canManage,
}: {
  serviceId: string;
  webhooks: OutboundWebhookView[];
  canManage: boolean;
}) {
  return (
    <SettingsSection
      title="Outbound webhooks"
      description="Send incident events as JSON to your own endpoints, automation workflows or internal systems."
      action={canManage ? <AddWebhookDialog serviceId={serviceId} /> : undefined}
      contentClassName="py-4"
    >
      {webhooks.length === 0 ? (
        <EmptyState
          icon={<Webhook className="h-8 w-8 text-muted-foreground" />}
          title="No outbound webhooks"
          description="Add one to push triggered, acknowledged and resolved events to another system."
        />
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {webhooks.map(webhook => (
            <li
              key={webhook.id}
              className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <span className="truncate">{webhook.name}</span>
                  <Badge variant="outline" size="xs" className="font-mono">
                    {webhook.type}
                  </Badge>
                </p>
                <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                  {webhook.url}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Badge variant={webhook.enabled ? 'success' : 'secondary'} size="xs">
                  {webhook.enabled ? 'Enabled' : 'Disabled'}
                </Badge>
                {canManage && (
                  <Button asChild variant="ghost" size="sm">
                    <Link
                      href={`/services/${serviceId}/webhooks/${webhook.id}/edit`}
                      aria-label={`Edit webhook ${webhook.name}`}
                    >
                      Edit
                    </Link>
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
