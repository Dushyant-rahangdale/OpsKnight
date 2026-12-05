'use client';

import { Clock, History, ShieldBan } from 'lucide-react';
import {
  DirectoryTable,
  EmptyState,
  RelativeTime,
  type DirectoryColumn,
} from '@/components/patterns';
import { PersonCell, RequestStatusPill } from '@/components/access/AccessUi';
import { CancelRequestButton, EndGrantButton } from '@/components/access/AccessControls';
import { StatusPill } from '@/components/settings/mcp/McpListKit';

export type SerializedMyAccessRequest = {
  id: string;
  description: string;
  status: string;
  createdAtIso: string;
  decidedByName: string | null;
  decisionNote: string | null;
  canCancel: boolean;
};

export function YourRequestsTable({
  rows,
  timeZone,
}: {
  rows: SerializedMyAccessRequest[];
  timeZone: string;
}) {
  const columns: DirectoryColumn<SerializedMyAccessRequest>[] = [
    {
      id: 'request',
      header: 'Request',
      cell: row => <span className="font-medium text-foreground">{row.description}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      cell: row => <RequestStatusPill status={row.status} />,
    },
    {
      id: 'requested',
      header: 'Requested',
      sortKey: 'createdAt',
      sortValue: row => Date.parse(row.createdAtIso),
      cell: row => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          <RelativeTime date={row.createdAtIso} format="long" timeZone={timeZone} />
        </span>
      ),
    },
    {
      id: 'outcome',
      header: 'Outcome',
      className: 'text-xs text-muted-foreground',
      cell: row => {
        const decided = row.decidedByName && (row.status === 'APPROVED' || row.status === 'DENIED');
        return (
          <div>
            <span>
              {row.status === 'PENDING'
                ? 'Waiting for an approver'
                : decided
                  ? `${row.status === 'APPROVED' ? 'Approved' : 'Declined'} by ${row.decidedByName}`
                  : '—'}
            </span>
            {row.decisionNote && <span className="mt-0.5 block italic">“{row.decisionNote}”</span>}
          </div>
        );
      },
    },
    {
      id: 'actions',
      label: 'Actions',
      header: <span className="sr-only">Actions</span>,
      className: 'w-px whitespace-nowrap text-right',
      cell: row => (row.canCancel ? <CancelRequestButton requestId={row.id} /> : null),
    },
  ];

  return (
    <DirectoryTable
      label="Your access requests"
      rows={rows}
      getRowId={row => row.id}
      columns={columns}
      mobileRow={row => {
        const decided = row.decidedByName && (row.status === 'APPROVED' || row.status === 'DENIED');
        return (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <span className="text-sm font-medium text-foreground">{row.description}</span>
              <RequestStatusPill status={row.status} />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>
                Requested <RelativeTime date={row.createdAtIso} format="long" timeZone={timeZone} />
              </span>
              <span>
                {row.status === 'PENDING'
                  ? 'Waiting for an approver'
                  : decided
                    ? `${row.status === 'APPROVED' ? 'Approved' : 'Declined'} by ${row.decidedByName}`
                    : '—'}
              </span>
            </div>
            {row.decisionNote && (
              <p className="text-xs italic text-muted-foreground">“{row.decisionNote}”</p>
            )}
            {row.canCancel && (
              <div className="pt-1">
                <CancelRequestButton requestId={row.id} />
              </div>
            )}
          </div>
        );
      }}
    />
  );
}

export type SerializedTemporaryGrant = {
  id: string;
  user: {
    id: string;
    name: string | null;
    email: string;
    avatarUrl: string | null;
  };
  accessLabel: string;
  isOneIncident: boolean;
  isEmergency: boolean;
  expiresAtIso: string;
  reason: string;
};

export function TemporaryGrantsTable({
  rows,
  timeZone,
  canEnd,
}: {
  rows: SerializedTemporaryGrant[];
  timeZone: string;
  canEnd: boolean;
}) {
  const columns: DirectoryColumn<SerializedTemporaryGrant>[] = [
    {
      id: 'person',
      header: 'Person',
      cell: row => (
        <PersonCell
          userId={row.user.id}
          name={row.user.name}
          email={row.user.email}
          avatarUrl={row.user.avatarUrl}
        />
      ),
    },
    {
      id: 'access',
      header: 'Access',
      cell: row => (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground">{row.accessLabel}</span>
          {row.isOneIncident && <StatusPill tone="neutral">One incident</StatusPill>}
          {row.isEmergency && (
            <StatusPill tone="warning" dot>
              Emergency
            </StatusPill>
          )}
        </div>
      ),
    },
    {
      id: 'ends',
      header: 'Ends',
      sortKey: 'expiresAt',
      sortValue: row => Date.parse(row.expiresAtIso),
      cell: row => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          <RelativeTime date={row.expiresAtIso} format="long" timeZone={timeZone} />
        </span>
      ),
    },
    {
      id: 'reason',
      header: 'Reason',
      className: 'max-w-xs',
      cell: row => (
        <span className="line-clamp-2 text-xs text-muted-foreground" title={row.reason}>
          {row.reason}
        </span>
      ),
    },
    ...(canEnd
      ? [
          {
            id: 'actions',
            label: 'Actions',
            header: <span className="sr-only">Actions</span>,
            className: 'w-px whitespace-nowrap text-right',
            cell: (row: SerializedTemporaryGrant) => (
              <EndGrantButton grantId={row.id} label="End access" />
            ),
          } satisfies DirectoryColumn<SerializedTemporaryGrant>,
        ]
      : []),
  ];

  return (
    <DirectoryTable
      label="Temporary and emergency access"
      rows={rows}
      getRowId={row => row.id}
      columns={columns}
      empty={
        <EmptyState
          variant="simple"
          size="sm"
          icon={<Clock className="h-5 w-5" aria-hidden="true" />}
          title="Nobody has temporary access"
          description="Approved time-limited requests and emergency access show here until they end."
        />
      }
      mobileRow={row => (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <PersonCell
              userId={row.user.id}
              name={row.user.name}
              email={row.user.email}
              avatarUrl={row.user.avatarUrl}
            />
            {row.isEmergency && (
              <StatusPill tone="warning" dot>
                Emergency
              </StatusPill>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-medium text-foreground">{row.accessLabel}</span>
            {row.isOneIncident && <StatusPill tone="neutral">One incident</StatusPill>}
            <span className="text-muted-foreground">
              · Ends <RelativeTime date={row.expiresAtIso} format="long" timeZone={timeZone} />
            </span>
          </div>
          {row.reason && <p className="line-clamp-2 text-xs text-muted-foreground">{row.reason}</p>}
          {canEnd && (
            <div className="pt-1">
              <EndGrantButton grantId={row.id} label="End access" />
            </div>
          )}
        </div>
      )}
    />
  );
}

export type SerializedDenialInsight = {
  path: string;
  rolesText: string;
  people: number;
  count: number;
};

export function MostDeniedTable({ rows }: { rows: SerializedDenialInsight[] }) {
  const columns: DirectoryColumn<SerializedDenialInsight>[] = [
    {
      id: 'path',
      header: 'Page or action',
      cell: row => (
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
          {row.path}
        </code>
      ),
    },
    {
      id: 'needed',
      header: 'Needed',
      className: 'text-xs text-muted-foreground',
      cell: row => row.rolesText,
    },
    {
      id: 'people',
      header: 'People',
      sortKey: 'people',
      sortValue: row => row.people,
      className: 'text-right tabular-nums',
      cell: row => row.people,
    },
    {
      id: 'count',
      header: 'Times',
      sortKey: 'count',
      sortValue: row => row.count,
      className: 'text-right tabular-nums',
      cell: row => row.count,
    },
  ];

  return (
    <DirectoryTable
      label="Most denied pages and actions in the last 7 days"
      rows={rows}
      getRowId={row => row.path}
      columns={columns}
      empty={
        <EmptyState
          variant="simple"
          size="sm"
          icon={<ShieldBan className="h-5 w-5" aria-hidden="true" />}
          title="No access denials recorded"
          description="When someone is blocked from a page or action, it shows here."
        />
      }
      mobileRow={row => (
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
              {row.path}
            </code>
            <span className="shrink-0 text-xs font-medium tabular-nums text-foreground">
              {row.count}×
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Needed: {row.rolesText}</span>
            <span className="tabular-nums">
              {row.people} {row.people === 1 ? 'person' : 'people'}
            </span>
          </div>
        </div>
      )}
    />
  );
}

export type SerializedDecidedRequest = {
  id: string;
  requester: {
    id: string;
    name: string | null;
    email: string;
    avatarUrl: string | null;
  };
  description: string;
  status: string;
  detailText: string;
  decisionNote: string | null;
};

export function DecidedRequestsTable({ rows }: { rows: SerializedDecidedRequest[] }) {
  const columns: DirectoryColumn<SerializedDecidedRequest>[] = [
    {
      id: 'person',
      header: 'Person',
      cell: row => (
        <PersonCell
          userId={row.requester.id}
          name={row.requester.name}
          email={row.requester.email}
          avatarUrl={row.requester.avatarUrl}
        />
      ),
    },
    {
      id: 'request',
      header: 'Request',
      cell: row => row.description,
    },
    {
      id: 'outcome',
      header: 'Outcome',
      cell: row => <RequestStatusPill status={row.status} />,
    },
    {
      id: 'details',
      header: 'Details',
      className: 'text-xs text-muted-foreground',
      cell: row => (
        <div>
          <span>{row.detailText}</span>
          {row.decisionNote && <span className="mt-0.5 block italic">“{row.decisionNote}”</span>}
        </div>
      ),
    },
  ];

  return (
    <DirectoryTable
      label="Recently decided access requests"
      rows={rows}
      getRowId={row => row.id}
      columns={columns}
      empty={
        <EmptyState
          variant="simple"
          size="sm"
          icon={<History className="h-5 w-5" aria-hidden="true" />}
          title="No decisions yet"
          description="Approved, declined, cancelled and expired requests show here for 30 days."
        />
      }
      mobileRow={row => (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <PersonCell
              userId={row.requester.id}
              name={row.requester.name}
              email={row.requester.email}
              avatarUrl={row.requester.avatarUrl}
            />
            <RequestStatusPill status={row.status} />
          </div>
          <p className="text-xs font-medium text-foreground">{row.description}</p>
          <p className="text-xs text-muted-foreground">{row.detailText}</p>
          {row.decisionNote && (
            <p className="text-xs italic text-muted-foreground">“{row.decisionNote}”</p>
          )}
        </div>
      )}
    />
  );
}
