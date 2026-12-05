'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog';
import { Button } from '@/components/ui/shadcn/button';
import { EmptyState } from '@/components/patterns';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { INTEGRATION_TYPES, IntegrationType, IntegrationCategory } from './integration-types';
import { createIntegration } from '@/app/(app)/services/actions';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { Loader2, Plus, Info, Search } from 'lucide-react';

interface AddIntegrationGridProps {
  serviceId: string;
}

export default function AddIntegrationGrid({ serviceId }: AddIntegrationGridProps) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const [selectedType, setSelectedType] = useState<IntegrationType | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<IntegrationCategory | 'All'>('All');

  const handleTypeClick = (type: IntegrationType) => {
    setSelectedType(type);
    setOpen(true);
  };

  const handleClose = () => {
    setOpen(false);
    setTimeout(() => setSelectedType(null), 300);
  };

  const categories: (IntegrationCategory | 'All')[] = [
    'All',
    'Cloud & Infrastructure',
    'Monitoring & APM',
    'CI/CD & Version Control',
    'Uptime & Status',
    'Incident Management',
    'Other',
  ];

  const filteredIntegrations = INTEGRATION_TYPES.filter(type => {
    const matchesSearch =
      type.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
      type.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = selectedCategory === 'All' || type.category === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  const handleSubmit = async (formData: FormData) => {
    setLoading(true);
    try {
      const result = await createIntegration(formData);
      if (result.error) {
        notify.error(result.error);
        return;
      }
      notify.success('Integration created successfully');
      router.refresh();
      handleClose();
    } catch (error) {
      console.error(error);
      const message = error instanceof Error ? error.message : 'Failed to create integration';
      notify.error(message);
    } finally {
      setLoading(false);
    }
  };

  const selectedTypeInfo = selectedType
    ? INTEGRATION_TYPES.find(t => t.value === selectedType)
    : null;

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="Search integrations"
            placeholder="Search integrations"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="h-10 pl-8 text-sm sm:h-9"
          />
        </div>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {filteredIntegrations.length} available
        </p>
      </div>

      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Filter by category"
      >
        {categories.map(category => {
          const active = selectedCategory === category;
          return (
            <button
              key={category}
              type="button"
              aria-pressed={active}
              onClick={() => setSelectedCategory(category)}
              className={cn(
                'min-h-9 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-0',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                active
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {category}
            </button>
          );
        })}
      </div>

      {filteredIntegrations.length === 0 ? (
        <EmptyState
          size="sm"
          icon={<Search />}
          title="No integrations found"
          description={
            <>
              No providers match &ldquo;{searchQuery}&rdquo; in &ldquo;{selectedCategory}&rdquo;.
            </>
          }
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('All');
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : (
        <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredIntegrations.map(type => (
            <li key={type.value}>
              <button
                type="button"
                onClick={() => handleTypeClick(type.value)}
                aria-label={`Add ${type.label} integration`}
                className="group flex h-full w-full items-start gap-2.5 rounded-xl border border-border/80 bg-card p-3 text-left transition-all hover:border-primary/50 hover:bg-muted/35 hover:shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md ring-1 ring-border [&_svg]:h-4 [&_svg]:w-4"
                  style={{ backgroundColor: type.iconBg }}
                  aria-hidden="true"
                >
                  {type.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-sm font-medium text-foreground group-hover:text-primary">
                      {type.label}
                    </span>
                    <Plus
                      className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary"
                      aria-hidden="true"
                    />
                  </span>
                  <span className="mt-0.5 line-clamp-1 block text-xs text-muted-foreground">
                    {type.description}
                  </span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground/80">
                    {type.category}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={open} onOpenChange={val => !val && handleClose()}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader className="space-y-1">
            <DialogTitle className="flex items-center gap-2.5 text-base font-semibold">
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md ring-1 ring-border [&_svg]:h-3.5 [&_svg]:w-3.5"
                style={{ backgroundColor: selectedTypeInfo?.iconBg || '#0f172a' }}
                aria-hidden="true"
              >
                {selectedTypeInfo?.icon}
              </span>
              <span>Add {selectedTypeInfo?.label}</span>
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              Name it to start receiving alerts from {selectedTypeInfo?.label}.
            </DialogDescription>
          </DialogHeader>

          {selectedTypeInfo && (
            <form action={handleSubmit} className="space-y-3.5 pt-2">
              <input type="hidden" name="serviceId" value={serviceId} />
              <input type="hidden" name="type" value={selectedTypeInfo.value} />

              <div className="space-y-1.5">
                <Label htmlFor="name" className="text-sm font-medium">
                  Integration name{' '}
                  <span className="text-status-critical" aria-hidden="true">
                    *
                  </span>
                </Label>
                <Input
                  id="name"
                  name="name"
                  placeholder={`e.g. Production ${selectedTypeInfo.label}`}
                  required
                  autoFocus
                  className="h-10 text-sm sm:h-9"
                />
              </div>

              {selectedTypeInfo.value === 'CLOUDWATCH' && (
                <div className="space-y-1.5">
                  <Label htmlFor="snsTopicArn" className="text-sm font-medium">
                    SNS topic ARN{' '}
                    <span className="text-status-critical" aria-hidden="true">
                      *
                    </span>
                  </Label>
                  <Input
                    id="snsTopicArn"
                    name="snsTopicArn"
                    placeholder="arn:aws:sns:us-east-1:123456789012:opsknight-alerts"
                    required
                    autoComplete="off"
                    aria-describedby="snsTopicArn-help"
                    className="h-10 font-mono text-xs sm:h-9"
                  />
                  <p id="snsTopicArn-help" className="text-xs text-muted-foreground">
                    Only signed messages from this exact topic are accepted.
                  </p>
                </div>
              )}

              <InlineNotice
                tone="info"
                icon={<Info className="mt-0.5 h-4 w-4 shrink-0" />}
                className="p-3 text-xs"
              >
                You&apos;ll get an integration key and webhook URL to set up in{' '}
                {selectedTypeInfo.label}.
              </InlineNotice>

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="ghost" onClick={handleClose} className="h-10 sm:h-9">
                  Cancel
                </Button>
                <Button type="submit" disabled={loading} className="h-10 sm:h-9">
                  {loading && (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  )}
                  Create integration
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
