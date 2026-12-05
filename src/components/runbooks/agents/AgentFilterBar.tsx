'use client';

import React, { useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { SearchableRunbookSelect } from '../SearchableRunbookSelect';
import { Input } from '@/components/ui/shadcn/input';
import { Button } from '@/components/ui/shadcn/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { Activity, Filter, Monitor } from 'lucide-react';
import { Label } from '@/components/ui/shadcn/label';
import { FilterBar, FilterField } from '@/components/patterns';

export type AgentFilterBarProps = {
  query: Record<string, string>;
};

export function AgentFilterBar({ query }: AgentFilterBarProps) {
  const router = useRouter();
  const pathname = usePathname();

  const [searchTerm, setSearchTerm] = useState(query.q ?? '');
  const [status, setStatus] = useState(query.status ?? 'all');
  const [selectedPool, setSelectedPool] = useState(query.pool ?? 'all');
  const [platform, setPlatform] = useState(query.platform ?? 'all');
  const [capability, setCapability] = useState(query.capability ?? '');
  const [label, setLabel] = useState(query.label ?? '');

  const isAttention = query.attention === '1';

  const hasActiveFilters = Boolean(
    status !== 'all' ||
    selectedPool !== 'all' ||
    platform !== 'all' ||
    capability.trim() ||
    label.trim() ||
    searchTerm.trim() ||
    isAttention
  );

  const advancedActiveCount = Number(Boolean(capability.trim())) + Number(Boolean(label.trim()));

  const applyFilters = (overrides: Partial<Record<string, string>> = {}) => {
    const params = new URLSearchParams();
    const merged = {
      q: searchTerm,
      status,
      pool: selectedPool,
      platform,
      capability,
      label,
      ...(isAttention ? { attention: '1' } : {}),
      ...overrides,
    };

    if (merged.q?.trim()) params.set('q', merged.q.trim());
    if (merged.status && merged.status !== 'all') params.set('status', merged.status);
    if (merged.pool && merged.pool !== 'all') params.set('pool', merged.pool);
    if (merged.platform && merged.platform !== 'all') params.set('platform', merged.platform);
    if (merged.capability?.trim()) params.set('capability', merged.capability.trim());
    if (merged.label?.trim()) params.set('label', merged.label.trim());
    if (merged.attention) params.set('attention', merged.attention);

    const queryString = params.toString();
    router.push(queryString ? `${pathname}?${queryString}` : pathname);
  };

  const resetFilters = () => {
    setSearchTerm('');
    setStatus('all');
    setSelectedPool('all');
    setPlatform('all');
    setCapability('');
    setLabel('');
    router.push(pathname);
  };

  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        applyFilters();
      }}
    >
      <FilterBar
        search={{
          value: searchTerm,
          onChange: setSearchTerm,
          placeholder: 'Search agents by name or hostname…',
          label: 'Search agents',
        }}
        filters={
          <>
            <FilterField label="Status" htmlFor="agent-filter-status">
              <Select
                value={status}
                onValueChange={val => {
                  setStatus(val);
                  applyFilters({ status: val });
                }}
              >
                <SelectTrigger
                  id="agent-filter-status"
                  aria-label="Filter by status"
                  className="h-9 w-[150px] text-sm"
                >
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <Activity
                      className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <SelectValue placeholder="Status" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All active</SelectItem>
                  <SelectItem value="ONLINE">Online</SelectItem>
                  <SelectItem value="DEGRADED">Degraded</SelectItem>
                  <SelectItem value="OFFLINE">Offline</SelectItem>
                  <SelectItem value="ENROLLING">Enrolling</SelectItem>
                  <SelectItem value="REVOKED">Revoked</SelectItem>
                </SelectContent>
              </Select>
            </FilterField>

            <FilterField label="Pool">
              <SearchableRunbookSelect
                kind="pool"
                label=""
                ariaLabel="Filter by pool"
                placeholder="All pools"
                value={selectedPool}
                className="sm:w-[190px]"
                onChange={val => {
                  setSelectedPool(val);
                  applyFilters({ pool: val });
                }}
              />
            </FilterField>

            <FilterField label="Platform" htmlFor="agent-filter-platform">
              <Select
                value={platform}
                onValueChange={val => {
                  setPlatform(val);
                  applyFilters({ platform: val });
                }}
              >
                <SelectTrigger
                  id="agent-filter-platform"
                  aria-label="Filter by platform"
                  className="h-9 w-[155px] text-sm"
                >
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <Monitor
                      className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <SelectValue placeholder="Platform" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All platforms</SelectItem>
                  <SelectItem value="linux">Linux</SelectItem>
                  <SelectItem value="darwin">macOS (Darwin)</SelectItem>
                  <SelectItem value="win32">Windows</SelectItem>
                </SelectContent>
              </Select>
            </FilterField>
          </>
        }
        advancedLabel="Capabilities & scheduling labels"
        advancedActiveCount={advancedActiveCount}
        defaultAdvancedOpen={advancedActiveCount > 0}
        advanced={
          <div className="col-span-full grid max-w-2xl gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="advanced-capability" className="text-xs text-muted-foreground">
                Required Capability
              </Label>
              <Input
                id="advanced-capability"
                value={capability}
                onChange={e => setCapability(e.target.value)}
                placeholder="e.g. RUNBOOK_EXECUTE_BASH"
                className="h-9 text-xs bg-background font-mono"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="advanced-label" className="text-xs text-muted-foreground">
                Scheduling Label Filter
              </Label>
              <Input
                id="advanced-label"
                value={label}
                onChange={e => setLabel(e.target.value)}
                placeholder="key=value (e.g. env=prod)"
                className="h-9 text-xs bg-background font-mono"
              />
            </div>
          </div>
        }
        hasActiveFilters={hasActiveFilters}
        onClearAll={resetFilters}
        actions={
          <Button
            type="submit"
            variant="outline"
            size="sm"
            aria-label="Apply filters"
            className="h-9 gap-1.5 px-3 text-xs font-medium shadow-2xs"
          >
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Apply filters</span>
          </Button>
        }
      />
    </form>
  );
}
