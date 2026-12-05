'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/shadcn/button';
import { EmptyState } from '@/components/patterns';
import { MoreHorizontal, ShieldCheck, LayoutList, Clock, Loader2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';

type PolicyListItem = {
  id: string;
  name: string;
  description: string | null;
  stepCount: number;
  serviceCount: number;
  services: { id: string; name: string }[];
};

type PolicyListTableProps = {
  policies: PolicyListItem[];
  canManagePolicies: boolean;
};

export default function PolicyListTable({ policies, canManagePolicies }: PolicyListTableProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [navigatingId, setNavigatingId] = useState<string | null>(null);

  const titleText = 'text-sm';
  const metaText = 'text-xs';
  const rowPad = 'p-3.5 md:p-4';

  if (policies.length === 0) {
    return (
      <EmptyState
        icon={<LayoutList />}
        title="No escalation policies yet"
        description={
          canManagePolicies
            ? 'Create a policy to define who gets notified when incidents occur.'
            : 'An admin or responder can create one to define who gets notified when incidents occur.'
        }
        action={
          canManagePolicies ? (
            <Button asChild>
              <Link href="/policies/create">Create policy</Link>
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {policies.map(policy => (
        <div
          key={policy.id}
          className={cn(
            'group relative rounded-xl border border-border bg-card shadow-2xs transition-colors',
            'hover:border-foreground/25',
            'focus-within:ring-2 focus-within:ring-ring',
            navigatingId === policy.id && 'opacity-70 pointer-events-none'
          )}
          onClick={e => {
            const target = e.target as HTMLElement;
            if (target.closest('[data-no-row-nav="true"]')) return;
            setNavigatingId(policy.id);
            startTransition(() => {
              router.push(`/policies/${policy.id}`);
            });
          }}
          role="button"
          tabIndex={0}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setNavigatingId(policy.id);
              startTransition(() => {
                router.push(`/policies/${policy.id}`);
              });
            }
          }}
        >
          {/* Loading overlay */}
          {navigatingId === policy.id && (
            <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-card/75 backdrop-blur-xs">
              <div className="flex items-center gap-2 rounded-full bg-primary/10 px-4 py-2">
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
                <span className="text-sm font-medium text-primary">Opening...</span>
              </div>
            </div>
          )}
          <div className={cn('flex gap-3 items-start', rowPad)}>
            {/* Main Content */}
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <Link
                  href={`/policies/${policy.id}`}
                  data-no-row-nav="true"
                  onClick={e => e.stopPropagation()}
                  className={cn(
                    'block font-semibold text-foreground leading-tight truncate',
                    titleText,
                    'group-hover:text-primary transition-colors'
                  )}
                >
                  {policy.name}
                </Link>
              </div>

              {policy.description && (
                <p className="text-sm text-muted-foreground line-clamp-1">{policy.description}</p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div
                  className={cn(
                    'flex flex-wrap items-center gap-3 text-muted-foreground',
                    metaText
                  )}
                >
                  {/* Steps Badge */}
                  <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted px-2 py-0.5 font-medium text-foreground">
                    <Clock className="h-3 w-3 text-muted-foreground" />
                    {policy.stepCount} step{policy.stepCount !== 1 ? 's' : ''}
                  </div>

                  <span className="opacity-30">|</span>

                  {/* Services Badge */}
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>
                      {policy.serviceCount} service{policy.serviceCount !== 1 ? 's' : ''}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="self-start sm:self-center" data-no-row-nav="true">
              {canManagePolicies && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-9 w-9 sm:h-8 sm:w-8 p-0 rounded-full border border-border bg-muted/50 hover:bg-muted"
                      onClick={e => e.stopPropagation()}
                      aria-label={`Actions for ${policy.name}`}
                    >
                      <MoreHorizontal
                        className="h-4 w-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <Link
                        href={`/policies/${policy.id}`}
                        className="flex items-center gap-2 cursor-pointer"
                      >
                        <LayoutList />
                        View Details
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {/* Note: Delete logic might need to be passed down or handled separately since PolicyDeleteButton has its own UI/Dialog */}
                    {/* For now, we link to details to delete, or we need to refactor PolicyDeleteButton to accept a trigger */}
                    {/* Ideally, we should allow delete from here too, but PolicyDeleteButton is its own complex component. 
                                 Let's keep it simple for now and only view details. */}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
