import Link from 'next/link';
import { Webhook } from 'lucide-react';
import AddWebhookDialog from '@/components/service/AddWebhookDialog';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';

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
      icon={<Webhook className="h-4 w-4" />}
      badge={
        <Badge
          variant={webhooks.length > 0 ? 'info' : 'secondary'}
          size="xs"
          className="tabular-nums"
        >
          {webhooks.length} configured
        </Badge>
      }
      description="Send incident events as JSON to your own endpoints, automation workflows or internal systems."
      action={canManage ? <AddWebhookDialog serviceId={serviceId} /> : undefined}
      contentClassName="py-4 md:py-5"
    >
      {webhooks.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border/90 bg-muted/15 px-4 py-8 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-background text-muted-foreground">
            <Webhook className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-foreground">No outbound webhooks</p>
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            Add an endpoint to push triggered, acknowledged, and resolved incident payloads in real
            time.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border/80 rounded-lg border border-border/80 bg-muted/10">
          {webhooks.map(webhook => (
            <li
              key={webhook.id}
              className="flex flex-col gap-2 px-4 py-3.5 transition-colors hover:bg-muted/25 sm:flex-row sm:items-center sm:justify-between"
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
