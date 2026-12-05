'use client';

import { memo, useState, useTransition } from 'react';
import { IncidentStatus } from '@prisma/client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTimezone } from '@/contexts/TimezoneContext';
import { formatDateTime } from '@/lib/timezone';
import StatusBadge from '../incident/StatusBadge';
import PriorityBadge from '@/components/incident/PriorityBadge';
import EscalationStatusBadge from '@/components/incident/EscalationStatusBadge';
import ResolveIncidentModal, {
  type ResolvingIncidentData,
} from '@/components/incident/ResolveIncidentModal';
import { Badge } from '@/components/ui/shadcn/badge';
import UserAvatar from '@/components/UserAvatar';
import { Clock, CheckCircle2, Users as UsersIcon, MoreHorizontal, Eye, Circle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/shadcn/button';
import CreateIncidentButton from '@/components/incident/CreateIncidentButton';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { updateIncidentStatus } from '@/app/(app)/incidents/actions';
import { notify } from '@/lib/toast';
import TruncatedText from '@/components/patterns/TruncatedText';

// Helper to format relative time
function formatDistanceToNow(date: Date, timeZone: string): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return formatDateTime(date, timeZone, { format: 'date' });
}

type Incident = {
  id: string;
  title: string;
  status: IncidentStatus;
  urgency: string;
  priority: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
  acknowledgedAt?: Date | null;
  escalationStatus?: string | null;
  currentEscalationStep?: number | null;
  nextEscalationAt?: Date | null;
  assignee: {
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  team: {
    id: string;
    name: string;
  } | null;
};

type IncidentListProps = {
  incidents: Incident[];
  serviceId: string;
  serviceName?: string;
};

function getStatusAccentBar(status: IncidentStatus): string {
  switch (status) {
    case 'OPEN':
      return 'bg-status-critical';
    case 'ACKNOWLEDGED':
      return 'bg-status-elevated';
    case 'RESOLVED':
      return 'bg-status-ok';
    case 'SNOOZED':
    case 'SUPPRESSED':
    default:
      return 'bg-muted-foreground/40';
  }
}

// Urgency Badge Component matching canonical incident page
function UrgencyBadge({ urgency }: { urgency: string }) {
  if (!urgency) return null;
  const normalized = urgency.toUpperCase();
  const variant =
    normalized === 'HIGH' ? 'danger' : normalized === 'MEDIUM' ? 'warning' : 'neutral';
  return (
    <Badge variant={variant} size="xs" title={`Urgency: ${normalized}`}>
      <span className="sr-only">Urgency </span>
      {normalized === 'HIGH' ? 'High' : normalized === 'MEDIUM' ? 'Med' : 'Low'}
    </Badge>
  );
}

function IncidentList({ incidents, serviceId, serviceName }: IncidentListProps) {
  const { userTimeZone } = useTimezone();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [resolvingIncident, setResolvingIncident] = useState<ResolvingIncidentData | null>(null);

  const handleStatusChange = (incidentId: string, newStatus: IncidentStatus) => {
    if (newStatus === 'RESOLVED') {
      const inc = incidents.find(i => i.id === incidentId);
      if (inc) {
        setResolvingIncident({
          id: inc.id,
          title: inc.title,
          service: serviceName ? { name: serviceName } : null,
        });
      }
      return;
    }

    startTransition(async () => {
      try {
        await updateIncidentStatus(incidentId, newStatus);
        notify.success(`Incident ${newStatus.toLowerCase()} successfully`);
        router.refresh();
      } catch (error) {
        const { getUserFacingErrorMessage } = await import('@/lib/user-facing-error');
        notify.error(getUserFacingErrorMessage(error) || 'Failed to update status');
      }
    });
  };

  if (incidents.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-card px-4 py-16 text-center text-card-foreground">
        <div className="mb-4 rounded-full bg-muted/60 p-4 ring-1 ring-border">
          <CheckCircle2 className="h-8 w-8 text-status-ok" aria-hidden="true" />
        </div>
        <h3 className="text-sm font-semibold text-foreground mb-1">No incidents recorded</h3>
        <p className="mb-6 max-w-sm text-sm text-muted-foreground">
          This service is running smoothly with no recorded incidents.
        </p>
        <CreateIncidentButton serviceId={serviceId} />
      </div>
    );
  }

  return (
    <>
      <ul
        className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs"
        aria-label="Incidents"
      >
        {incidents.map(incident => {
          const incidentStatus = incident.status;

          return (
            <li
              key={incident.id}
              className="group relative transition-colors hover:bg-muted/40 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring motion-reduce:transition-none"
            >
              <div
                aria-hidden="true"
                className={cn(
                  'absolute bottom-2.5 left-0 top-2.5 w-1 rounded-r-full',
                  getStatusAccentBar(incidentStatus)
                )}
              />

              <div className="flex flex-col gap-2.5 py-3 pl-4 pr-3 sm:flex-row sm:items-center md:pl-5">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {/* The title link stretches over the whole card; actions sit above it (z-10). */}
                    <Link
                      href={`/incidents/${incident.id}`}
                      className="block min-w-0 max-w-full text-sm font-bold leading-snug text-foreground transition-colors after:absolute after:inset-0 after:content-[''] group-hover:text-primary focus-visible:outline-none md:text-base"
                    >
                      <TruncatedText
                        text={incident.title}
                        lines={2}
                        className="relative z-10 text-sm font-bold leading-snug md:text-base"
                      />
                    </Link>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <StatusBadge status={incidentStatus} size="sm" showDot />
                      <PriorityBadge priority={incident.priority} size="sm" />
                      <UrgencyBadge urgency={incident.urgency} />
                      {incident.escalationStatus && (
                        <EscalationStatusBadge
                          status={incident.escalationStatus}
                          currentStep={incident.currentEscalationStep}
                          nextEscalationAt={incident.nextEscalationAt}
                          size="sm"
                        />
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-mono">#{incident.id.slice(-5).toUpperCase()}</span>
                    <span aria-hidden="true">&middot;</span>
                    <time
                      dateTime={new Date(incident.createdAt).toISOString()}
                      title={formatDateTime(incident.createdAt, userTimeZone, {
                        format: 'datetime',
                        includeTimeZone: true,
                      })}
                      className="flex items-center gap-1.5"
                    >
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {formatDistanceToNow(new Date(incident.createdAt), userTimeZone)}
                    </time>
                  </div>
                </div>

                <div className="relative z-10 flex shrink-0 flex-wrap items-center gap-2 sm:self-center">
                  {incident.assignee ? (
                    <div className="flex items-center gap-1.5 rounded-full border border-border bg-muted/40 py-0.5 pl-0.5 pr-2 text-xs font-medium text-foreground">
                      <UserAvatar
                        userId={incident.assignee.id || incident.assignee.name}
                        avatarUrl={incident.assignee.avatarUrl}
                        name={incident.assignee.name}
                        gender={incident.assignee.gender}
                        size="xs"
                        aria-hidden
                      />
                      <TruncatedText text={incident.assignee.name} className="max-w-[120px]" />
                    </div>
                  ) : incident.team ? (
                    <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium text-foreground">
                      <UsersIcon className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                      <span className="sr-only">Team </span>
                      <TruncatedText text={incident.team.name} className="max-w-[120px]" />
                    </div>
                  ) : (
                    <span className="px-1 text-xs text-muted-foreground">Unassigned</span>
                  )}

                  {/* Quick Triage Actions */}
                  {incidentStatus === 'OPEN' && (
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid="quick-ack-btn"
                      aria-label={`Acknowledge incident ${incident.title}`}
                      onClick={() => handleStatusChange(incident.id, 'ACKNOWLEDGED')}
                      disabled={isPending}
                      className="h-10 shrink-0 gap-1 px-2.5 text-xs sm:h-8"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Ack</span>
                    </Button>
                  )}

                  {incidentStatus === 'ACKNOWLEDGED' && (
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid="quick-resolve-btn"
                      aria-label={`Resolve incident ${incident.title}`}
                      onClick={() => {
                        setResolvingIncident({
                          id: incident.id,
                          title: incident.title,
                          service: serviceName ? { name: serviceName } : null,
                        });
                      }}
                      disabled={isPending}
                      className="h-10 shrink-0 gap-1 px-2.5 text-xs sm:h-8"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Resolve</span>
                    </Button>
                  )}

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-10 w-10 shrink-0 rounded-lg border border-border p-0 text-muted-foreground hover:text-foreground sm:h-8 sm:w-8"
                        aria-label={`Actions for incident ${incident.title}`}
                      >
                        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem asChild>
                        <Link
                          href={`/incidents/${incident.id}`}
                          className="flex cursor-pointer items-center gap-2"
                        >
                          <Eye />
                          View details
                        </Link>
                      </DropdownMenuItem>

                      <DropdownMenuSeparator />

                      {incident.status !== 'RESOLVED' && (
                        <DropdownMenuItem
                          onSelect={e => {
                            e.preventDefault();
                            setResolvingIncident({
                              id: incident.id,
                              title: incident.title,
                              service: serviceName ? { name: serviceName } : null,
                            });
                          }}
                        >
                          <CheckCircle2 />
                          Resolve
                        </DropdownMenuItem>
                      )}

                      {incident.status !== 'ACKNOWLEDGED' && incident.status !== 'RESOLVED' && (
                        <DropdownMenuItem
                          onSelect={() => handleStatusChange(incident.id, 'ACKNOWLEDGED')}
                        >
                          <CheckCircle2 />
                          Acknowledge
                        </DropdownMenuItem>
                      )}

                      {incident.status === 'ACKNOWLEDGED' && (
                        <DropdownMenuItem onSelect={() => handleStatusChange(incident.id, 'OPEN')}>
                          <Circle />
                          Unacknowledge
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {/* Centralized Resolve Incident Modal */}
      <ResolveIncidentModal
        incident={resolvingIncident}
        open={!!resolvingIncident}
        onOpenChange={open => {
          if (!open) setResolvingIncident(null);
        }}
      />
    </>
  );
}

// Memoize IncidentList to prevent unnecessary re-renders when parent updates
export default memo(IncidentList, (prevProps, nextProps) => {
  if (prevProps.serviceId !== nextProps.serviceId) return false;
  if (prevProps.serviceName !== nextProps.serviceName) return false;
  if (prevProps.incidents.length !== nextProps.incidents.length) return false;

  let index = 0;
  for (const inc of prevProps.incidents) {
    const nextInc = nextProps.incidents.at(index);
    index += 1;
    if (!inc || !nextInc) return false;
    if (inc.id !== nextInc.id) return false;
    if (inc.status !== nextInc.status) return false;
    if (inc.urgency !== nextInc.urgency) return false;
    if (inc.priority !== nextInc.priority) return false;
    if (inc.createdAt.getTime() !== nextInc.createdAt.getTime()) return false;
    if (inc.resolvedAt?.getTime() !== nextInc.resolvedAt?.getTime()) return false;
    if (inc.assignee?.id !== nextInc.assignee?.id) return false;
    if (inc.team?.id !== nextInc.team?.id) return false;
    if (inc.team?.name !== nextInc.team?.name) return false;
    if (inc.escalationStatus !== nextInc.escalationStatus) return false;
    if (inc.currentEscalationStep !== nextInc.currentEscalationStep) return false;
  }
  return true;
});
