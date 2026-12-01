'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { CheckCircle2, Key, RefreshCw, Trash2 } from 'lucide-react';
import CopyButton from '@/components/service/CopyButton';
import { rotateIntegrationSecret, clearIntegrationSecret } from '@/app/(app)/services/actions';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { InlineNotice } from '@/components/ui/InlineNotice';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/shadcn/alert-dialog';

interface IntegrationSecretControlProps {
  integrationId: string;
  serviceId: string;
  hasSecret?: boolean;
  initialSecret?: string | null;
  /** False for providers that cannot sign requests with this secret. */
  signingSupported?: boolean;
  className?: string;
}

export default function IntegrationSecretControl({
  integrationId,
  serviceId,
  hasSecret,
  initialSecret,
  signingSupported = true,
  className,
}: IntegrationSecretControlProps) {
  const isInitiallyConfigured = Boolean(hasSecret ?? initialSecret);
  const [loading, setLoading] = useState(false);
  const [configured, setConfigured] = useState(isInitiallyConfigured);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(initialSecret || null);

  const handleRotate = async () => {
    setLoading(true);
    try {
      const result = await rotateIntegrationSecret(integrationId, serviceId);
      setConfigured(true);
      setRevealedSecret(result.secret);
      notify.success('Secret rotated successfully');
    } catch (_error) {
      notify.error('Failed to rotate secret');
    } finally {
      setLoading(false);
    }
  };

  const handleClear = async () => {
    setLoading(true);
    try {
      await clearIntegrationSecret(integrationId, serviceId);
      setConfigured(false);
      setRevealedSecret(null);
      notify.success('Secret cleared successfully');
    } catch (_error) {
      notify.error('Failed to clear secret');
    } finally {
      setLoading(false);
    }
  };

  if (!configured && !signingSupported) return null;

  const label = (
    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
      <Key className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Signature secret</span>
      <span className="font-normal text-muted-foreground/80">(optional)</span>
    </div>
  );

  if (!configured) {
    return (
      <div className={cn('space-y-1.5', className)}>
        {label}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-muted/20 p-2.5">
          <span className="text-xs text-muted-foreground">
            No secret set, so signature verification is off.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={handleRotate}
            disabled={loading}
            className="min-h-10 shrink-0 text-xs sm:h-8 sm:min-h-0"
          >
            <RefreshCw
              className={cn('mr-1.5 h-3.5 w-3.5', loading && 'animate-spin')}
              aria-hidden="true"
            />
            Generate secret
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {label}
        <span className="flex items-center gap-1 text-xs font-medium text-status-ok">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Verification on
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-xs">
        <span className="min-w-0 flex-1 truncate text-foreground">
          {revealedSecret || (
            <>
              <span aria-hidden="true">••••••••••••••••••••••••••••••••</span>
              <span className="sr-only">Secret hidden</span>
            </>
          )}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {revealedSecret && <CopyButton text={revealedSecret} label="Copy signature secret" />}

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="h-10 w-10 text-muted-foreground hover:text-foreground sm:h-8 sm:w-8"
                aria-label="Rotate signature secret"
                title="Rotate secret"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Rotate secret?</AlertDialogTitle>
                <AlertDialogDescription>
                  A new secret is generated and the old one stops working immediately. Update the
                  sending tool&apos;s webhook settings afterwards.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={handleRotate}>Rotate secret</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="h-10 w-10 text-muted-foreground hover:text-destructive sm:h-8 sm:w-8"
                aria-label="Remove signature secret"
                title="Remove secret"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Turn off signature verification?</AlertDialogTitle>
                <AlertDialogDescription>
                  Removing the secret turns off signature verification for this integration.
                  Webhooks will still be processed, without HMAC checks.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleClear}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  Turn off verification
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
      {signingSupported ? (
        <p className="text-xs text-muted-foreground">
          Inbound webhooks must be HMAC-signed with this secret. Keep it private.
        </p>
      ) : (
        <InlineNotice tone="warning" urgency="assertive">
          This provider can&apos;t sign webhooks with this secret. Remove it: it doesn&apos;t
          protect the endpoint and can cause deliveries to be rejected.
        </InlineNotice>
      )}
    </div>
  );
}
