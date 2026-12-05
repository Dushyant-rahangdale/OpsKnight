'use client';

import * as React from 'react';
import { useActionState, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod/v3';
import Link from 'next/link';
import { Button } from '@/components/ui/shadcn/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/shadcn/form';
import { Input } from '@/components/ui/shadcn/input';
import { Textarea } from '@/components/ui/shadcn/textarea';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/shadcn/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import { cn } from '@/lib/utils';
import { SeverityBadge, TruncatedText, toneClasses } from '@/components/patterns';
import TemplateDefaultRoles, {
  type TemplateDefaultRolesValue,
} from '@/components/incident/TemplateDefaultRoles';
import TemplateMarkdownPreview from '@/components/incident/TemplateMarkdownPreview';
import {
  Check,
  ChevronsUpDown,
  Eye,
  Globe,
  Loader2,
  Lock,
  PenLine,
  Server,
  UsersRound,
} from 'lucide-react';

type Service = {
  id: string;
  name: string;
};

// Zod Schema. Length limits mirror IncidentTemplateInputSchema (server-only), so the server
// never rejects what this form accepted.
export const templateFormSchema = z.object({
  name: z.string().min(3, 'Name must be at least 3 characters').max(100),
  description: z.string().max(5000, 'Description must be 5000 characters or fewer').optional(),
  title: z
    .string()
    .min(5, 'Default Title must be at least 5 characters')
    .max(200, 'Default Title must be 200 characters or fewer'),
  descriptionText: z
    .string()
    .max(10000, 'Default Description must be 10000 characters or fewer')
    .optional(),
  defaultUrgency: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  defaultPriority: z.string().optional(),
  defaultServiceId: z.string().optional(),
  isPublic: z.boolean(),
});

type FormValues = z.infer<typeof templateFormSchema>;

export type TemplateFormInitialValues = Partial<FormValues> & {
  defaultRoles?: TemplateDefaultRolesValue;
};

type TemplateCreateFormProps = {
  services: Service[];
  /** Active users offered as default role holders. */
  users?: Array<{ id: string; name: string }>;
  action: (prevState: null, formData: FormData) => Promise<null>;
  initialValues?: TemplateFormInitialValues;
  mode?: 'create' | 'edit';
  hidePreview?: boolean;
  onCancel?: () => void;
};

const URGENCY_OPTIONS = [
  {
    value: 'HIGH' as const,
    label: 'High',
    hint: 'Pages on-call responders immediately across configured urgent channels.',
  },
  {
    value: 'MEDIUM' as const,
    label: 'Medium',
    hint: 'Notifies responders according to standard escalation notification rules.',
  },
  {
    value: 'LOW' as const,
    label: 'Low',
    hint: 'Non-urgent behavior that respects quiet hours and notification preferences.',
  },
];

const PRIORITY_OPTIONS = [
  { value: 'P1', title: 'P1 — Crisis / Critical outage' },
  { value: 'P2', title: 'P2 — Major degradation' },
  { value: 'P3', title: 'P3 — Moderate impact' },
  { value: 'P4', title: 'P4 — Minor impact' },
  { value: 'P5', title: 'P5 — Informational' },
] as const;

export default function TemplateCreateForm({
  services,
  users = [],
  action,
  initialValues,
  mode = 'create',
  hidePreview = false,
  onCancel,
}: TemplateCreateFormProps) {
  const [descTab, setDescTab] = useState<'write' | 'preview'>('write');
  const [defaultRoles, setDefaultRoles] = useState<TemplateDefaultRolesValue>(
    initialValues?.defaultRoles ?? {}
  );
  const [serviceOpen, setServiceOpen] = useState(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(templateFormSchema),
    defaultValues: {
      name: initialValues?.name ?? '',
      description: initialValues?.description ?? '',
      title: initialValues?.title ?? '',
      descriptionText: initialValues?.descriptionText ?? '',
      defaultUrgency: initialValues?.defaultUrgency ?? 'HIGH',
      defaultPriority: initialValues?.defaultPriority ?? 'P1',
      defaultServiceId: initialValues?.defaultServiceId ?? '',
      isPublic: initialValues?.isPublic ?? true,
    },
  });

  const watchedName = useWatch({ control: form.control, name: 'name' });
  const watchedTitle = useWatch({ control: form.control, name: 'title' });
  const watchedUrgency = useWatch({ control: form.control, name: 'defaultUrgency' });
  const watchedPriority = useWatch({ control: form.control, name: 'defaultPriority' });
  const watchedServiceId = useWatch({ control: form.control, name: 'defaultServiceId' });
  const watchedIsPublic = useWatch({ control: form.control, name: 'isPublic' });
  const watchedDescText = useWatch({ control: form.control, name: 'descriptionText' });

  const selectedService = services.find(s => s.id === watchedServiceId);
  const activeUrgency =
    URGENCY_OPTIONS.find(option => option.value === watchedUrgency) ?? URGENCY_OPTIONS[0];
  const assignedRolesCount = Object.values(defaultRoles).filter(Boolean).length;

  const [_state, formAction, isPending] = useActionState(action, null);

  const onSubmit = (data: FormValues) => {
    const formData = new FormData();
    formData.append('name', data.name);
    formData.append('description', data.description || '');
    formData.append('title', data.title);
    formData.append('descriptionText', data.descriptionText || '');
    formData.append('defaultUrgency', data.defaultUrgency);
    if (data.defaultPriority) formData.append('defaultPriority', data.defaultPriority);
    if (data.defaultServiceId) formData.append('defaultServiceId', data.defaultServiceId);
    if (data.isPublic) formData.append('isPublic', 'on');
    for (const [roleKey, userId] of Object.entries(defaultRoles)) {
      if (userId) formData.append(`defaultRole_${roleKey}`, userId);
    }

    React.startTransition(() => {
      formAction(formData);
    });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        <div
          className={cn(
            'grid grid-cols-1 items-start gap-6',
            !hidePreview && 'lg:grid-cols-12 lg:gap-8'
          )}
        >
          {/* Main configuration panel */}
          <div
            className={cn(
              'overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-xs divide-y divide-border',
              !hidePreview && 'lg:col-span-8'
            )}
          >
            {/* Section 1: Template Identity */}
            <section className="space-y-4 px-5 py-5 sm:px-6">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Template Identity</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Name, usage summary, and sharing visibility within OpsKnight.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-medium text-foreground">
                        Template Name <span className="text-destructive">*</span>
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder="e.g. Database Connection Pool Exhaustion"
                          className="h-9 text-sm"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage className="text-xs" />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-medium text-foreground">
                        Internal Guidance
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder="When should responders pick this template?"
                          className="h-9 text-sm"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage className="text-xs" />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="isPublic"
                render={({ field }) => (
                  <FormItem className="space-y-2">
                    <FormLabel className="text-xs font-medium text-foreground">
                      Visibility
                    </FormLabel>
                    <FormControl>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          aria-pressed={field.value}
                          onClick={() => field.onChange(true)}
                          className={cn(
                            'flex items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer',
                            field.value
                              ? 'border-foreground/50 bg-muted/60 text-foreground shadow-2xs'
                              : 'border-border bg-background text-muted-foreground hover:bg-muted/30 hover:text-foreground'
                          )}
                        >
                          <Globe className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-foreground">
                              Public SOP
                            </span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              Shared across all responders in the workspace.
                            </span>
                          </div>
                        </button>

                        <button
                          type="button"
                          aria-pressed={!field.value}
                          onClick={() => field.onChange(false)}
                          className={cn(
                            'flex items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer',
                            !field.value
                              ? 'border-foreground/50 bg-muted/60 text-foreground shadow-2xs'
                              : 'border-border bg-background text-muted-foreground hover:bg-muted/30 hover:text-foreground'
                          )}
                        >
                          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-foreground">
                              Private SOP
                            </span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              Only visible in your own template picker.
                            </span>
                          </div>
                        </button>
                      </div>
                    </FormControl>
                    <FormMessage className="text-xs" />
                  </FormItem>
                )}
              />
            </section>

            {/* Section 2: Incident Defaults */}
            <section className="space-y-4 px-5 py-5 sm:px-6">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Incident Defaults</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Values pre-filled automatically when an incident is declared from this template.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="title"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-medium text-foreground">
                        Default Incident Title <span className="text-destructive">*</span>
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder="e.g. [P1] Primary Database Pool Exhaustion Detected"
                          className="h-9 text-sm"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage className="text-xs" />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="defaultServiceId"
                  render={({ field }) => (
                    <FormItem className="flex flex-col">
                      <FormLabel className="text-xs font-medium text-foreground">
                        Affected Service
                      </FormLabel>
                      <Popover open={serviceOpen} onOpenChange={setServiceOpen}>
                        <PopoverTrigger asChild>
                          <FormControl>
                            <Button
                              variant="outline"
                              role="combobox"
                              aria-expanded={serviceOpen}
                              className={cn(
                                'h-9 w-full justify-between bg-background text-sm font-normal cursor-pointer',
                                !field.value && 'text-muted-foreground'
                              )}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <Server
                                  className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                                  aria-hidden="true"
                                />
                                <TruncatedText
                                  text={
                                    (field.value
                                      ? services.find(s => s.id === field.value)?.name
                                      : undefined) ?? 'Select service (optional)'
                                  }
                                />
                              </span>
                              <ChevronsUpDown
                                className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50"
                                aria-hidden="true"
                              />
                            </Button>
                          </FormControl>
                        </PopoverTrigger>
                        <PopoverContent
                          className="w-(--radix-popover-trigger-width) p-0"
                          align="start"
                        >
                          <Command>
                            <CommandInput
                              placeholder="Search services..."
                              className="h-9 text-xs"
                            />
                            <CommandList>
                              <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
                                No matching service found.
                              </CommandEmpty>
                              <CommandGroup>
                                <CommandItem
                                  value="none"
                                  onSelect={() => {
                                    form.setValue('defaultServiceId', '');
                                    setServiceOpen(false);
                                  }}
                                  className="cursor-pointer text-xs"
                                >
                                  <Check
                                    className={cn(
                                      'mr-2 h-3.5 w-3.5',
                                      !field.value ? 'opacity-100' : 'opacity-0'
                                    )}
                                  />
                                  None (select during declaration)
                                </CommandItem>
                                {services.map(service => (
                                  <CommandItem
                                    value={service.name}
                                    key={service.id}
                                    onSelect={() => {
                                      form.setValue('defaultServiceId', service.id);
                                      setServiceOpen(false);
                                    }}
                                    className="cursor-pointer text-xs"
                                  >
                                    <Check
                                      className={cn(
                                        'mr-2 h-3.5 w-3.5 shrink-0',
                                        service.id === field.value ? 'opacity-100' : 'opacity-0'
                                      )}
                                    />
                                    <TruncatedText text={service.name} side="right" />
                                  </CommandItem>
                                ))}
                              </CommandGroup>
                            </CommandList>
                          </Command>
                        </PopoverContent>
                      </Popover>
                      <FormMessage className="text-xs" />
                    </FormItem>
                  )}
                />
              </div>

              {/* Urgency & Priority (stacked full width inside studio so chips never truncate) */}
              <div className="grid grid-cols-1 gap-4">
                <FormField
                  control={form.control}
                  name="defaultUrgency"
                  render={({ field }) => (
                    <FormItem className="space-y-1.5">
                      <FormLabel className="text-xs font-medium text-foreground">
                        Default Urgency
                      </FormLabel>
                      <FormControl>
                        <div
                          role="group"
                          aria-label="Default urgency"
                          className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/40 p-1"
                        >
                          {URGENCY_OPTIONS.map(opt => {
                            const isSelected = field.value === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => field.onChange(opt.value)}
                                className={cn(
                                  'flex h-8 items-center justify-center rounded-md px-2 text-xs font-medium transition-colors cursor-pointer',
                                  isSelected
                                    ? 'bg-background text-foreground shadow-2xs font-semibold'
                                    : 'text-muted-foreground hover:text-foreground'
                                )}
                              >
                                <SeverityBadge urgency={opt.value} size="xs" />
                              </button>
                            );
                          })}
                        </div>
                      </FormControl>
                      <p className="text-xs text-muted-foreground">{activeUrgency.hint}</p>
                      <FormMessage className="text-xs" />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="defaultPriority"
                  render={({ field }) => (
                    <FormItem className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <FormLabel className="text-xs font-medium text-foreground">
                          Default Priority
                        </FormLabel>
                        {field.value && (
                          <button
                            type="button"
                            onClick={() => field.onChange('')}
                            className="text-xs text-muted-foreground hover:text-foreground hover:underline cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <FormControl>
                        <div
                          role="group"
                          aria-label="Default priority"
                          className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted/40 p-1 sm:grid-cols-5"
                        >
                          {PRIORITY_OPTIONS.map(opt => {
                            const isSelected = field.value === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                title={opt.title}
                                aria-pressed={isSelected}
                                onClick={() => field.onChange(isSelected ? '' : opt.value)}
                                className={cn(
                                  'flex h-8 items-center justify-center rounded-md text-xs transition-colors cursor-pointer',
                                  isSelected
                                    ? 'bg-background text-foreground shadow-2xs font-semibold'
                                    : 'text-muted-foreground hover:text-foreground'
                                )}
                              >
                                <SeverityBadge priority={opt.value} size="xs" />
                              </button>
                            );
                          })}
                        </div>
                      </FormControl>
                      <p className="text-xs text-muted-foreground">
                        Optional initial severity level (click active priority to unset).
                      </p>
                      <FormMessage className="text-xs" />
                    </FormItem>
                  )}
                />
              </div>

              {/* Description & Runbook Checklist */}
              <FormField
                control={form.control}
                name="descriptionText"
                render={({ field }) => (
                  <FormItem className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <FormLabel className="text-xs font-medium text-foreground">
                        Default Description &amp; Triage Steps
                      </FormLabel>
                      <div
                        role="group"
                        aria-label="Description mode"
                        className="inline-flex rounded-md border border-border bg-muted/50 p-0.5 text-xs"
                      >
                        <button
                          type="button"
                          aria-pressed={descTab === 'write'}
                          onClick={() => setDescTab('write')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-sm px-2.5 py-0.5 font-medium transition-colors cursor-pointer',
                            descTab === 'write'
                              ? 'bg-background text-foreground shadow-2xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          <PenLine className="h-3 w-3" aria-hidden="true" />
                          Write
                        </button>
                        <button
                          type="button"
                          aria-pressed={descTab === 'preview'}
                          onClick={() => setDescTab('preview')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-sm px-2.5 py-0.5 font-medium transition-colors cursor-pointer',
                            descTab === 'preview'
                              ? 'bg-background text-foreground shadow-2xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          Preview
                        </button>
                      </div>
                    </div>

                    <FormControl>
                      {descTab === 'write' ? (
                        <div className="space-y-1.5">
                          <Textarea
                            placeholder={
                              'Provide triage instructions, dashboard links, or runbook steps...\n\n### Immediate Checklist\n- Verify database connection pool metrics\n- Check error rate spike on observability dashboard'
                            }
                            className="min-h-[140px] font-mono text-xs leading-relaxed"
                            {...field}
                          />
                          <p className="text-xs text-muted-foreground">
                            Supports <code>**bold**</code>, <code>`inline code`</code>,{' '}
                            <code>### Headings</code>, and bullet lists.
                          </p>
                        </div>
                      ) : (
                        <div className="min-h-[140px] rounded-lg border border-border bg-muted/20 p-3.5">
                          <TemplateMarkdownPreview content={field.value || ''} />
                        </div>
                      )}
                    </FormControl>
                    <FormMessage className="text-xs" />
                  </FormItem>
                )}
              />
            </section>

            {/* Section 3: Default Roles */}
            <TemplateDefaultRoles
              users={users}
              value={defaultRoles}
              onChange={setDefaultRoles}
              embedded
            />

            {/* Footer actions */}
            <div className="flex flex-wrap items-center justify-end gap-2.5 bg-muted/20 px-5 py-4 sm:px-6">
              {onCancel ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onCancel}
                  disabled={isPending}
                >
                  Cancel
                </Button>
              ) : (
                <Button asChild type="button" variant="outline" size="sm">
                  <Link href="/incidents/templates">Cancel</Link>
                </Button>
              )}
              <Button type="submit" size="sm" disabled={isPending} className="min-w-32">
                {isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    {mode === 'edit' ? 'Saving...' : 'Creating...'}
                  </>
                ) : mode === 'edit' ? (
                  'Save Changes'
                ) : (
                  'Create Template'
                )}
              </Button>
            </div>
          </div>

          {/* Right Live Preview Column */}
          {!hidePreview && (
            <aside className="rounded-lg border border-border bg-card text-card-foreground shadow-xs divide-y divide-border lg:col-span-4 lg:sticky lg:top-6">
              <div className="px-4 py-3 sm:px-5">
                <h2 className="text-sm font-semibold text-foreground">Preview</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  How this template renders across incident workflows.
                </p>
              </div>

              <div className="space-y-2 p-4 sm:px-5">
                <p className="text-xs font-medium text-muted-foreground">Modal Picker Preview</p>
                <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <TruncatedText
                        text={watchedName || 'Template Name'}
                        className="font-medium text-foreground"
                      />
                      {watchedPriority && <SeverityBadge priority={watchedPriority} size="xs" />}
                    </div>
                    {selectedService && (
                      <TruncatedText
                        text={selectedService.name}
                        className="text-2xs text-muted-foreground"
                      />
                    )}
                  </div>
                  <Check className="h-3.5 w-3.5 shrink-0 text-foreground" aria-hidden="true" />
                </div>
              </div>

              <div className="space-y-2.5 p-4 sm:px-5">
                <p className="text-xs font-medium text-muted-foreground">Incident Card Preview</p>
                <div className="space-y-2.5 rounded-md border border-border bg-background p-3.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SeverityBadge urgency={watchedUrgency} size="xs" />
                    {watchedPriority && <SeverityBadge priority={watchedPriority} size="xs" />}
                    {watchedIsPublic ? (
                      <span
                        className={cn(
                          'inline-flex h-5 items-center gap-1 rounded-full border px-2 text-2xs font-medium',
                          toneClasses('ok').soft
                        )}
                      >
                        <Globe className="h-2.5 w-2.5" aria-hidden="true" />
                        Public
                      </span>
                    ) : (
                      <span className="inline-flex h-5 items-center gap-1 rounded-full border border-border bg-muted px-2 text-2xs font-medium text-muted-foreground">
                        <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        Private
                      </span>
                    )}
                  </div>

                  <div>
                    <TruncatedText
                      as="h3"
                      lines={1}
                      text={watchedTitle || 'Incident title appears here'}
                      className="text-xs font-semibold text-foreground"
                    />
                    {watchedDescText ? (
                      <TruncatedText
                        as="p"
                        lines={2}
                        text={watchedDescText}
                        className="mt-1 text-xs text-muted-foreground"
                      />
                    ) : (
                      <p className="mt-1 text-xs text-muted-foreground">
                        No default runbook notes configured.
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs text-muted-foreground">
                    {selectedService ? (
                      <span className="flex min-w-0 items-center gap-1 font-medium text-foreground">
                        <Server
                          className="h-3 w-3 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <TruncatedText text={selectedService.name} className="max-w-44" />
                      </span>
                    ) : (
                      <span>Service chosen during triage</span>
                    )}
                    {assignedRolesCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground tabular-nums">
                        <UsersRound className="h-3 w-3" aria-hidden="true" />
                        {assignedRolesCount} role{assignedRolesCount === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </aside>
          )}
        </div>
      </form>
    </Form>
  );
}
