'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Sparkles, Wand2 } from 'lucide-react';
import {
  createDashboardAction,
  draftDashboardAction,
  draftFromLinkAction,
} from '@/app/(app)/reports/dashboards/actions';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { getCatalogEntry } from '@/lib/reports/catalog';
import type { WidgetInput } from '@/lib/reports/dashboard-model';
import { notify } from '@/lib/toast';
import LayoutThumbnail from './LayoutThumbnail';

const EXAMPLES = [
  'Weekly SLA and error budgets for the payments team',
  'How noisy are our alerts and what is AIOps saving us',
  'On-call fatigue for the platform team this quarter',
];

type Draft = {
  name: string;
  filters: string;
  source: 'ai' | 'template';
  templateId?: string;
  widgets: WidgetInput[];
};

/**
 * Describe a dashboard in a sentence and get a draft built from the metric catalog. The draft is
 * shown first; it becomes a dashboard only when the person creates it, and opens in edit mode.
 */
export default function AiDashboardBuilder({ aiAvailable }: { aiAvailable: boolean }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [drafting, startDraft] = useTransition();
  const [creating, startCreate] = useTransition();

  // A draft Squire prepared: /reports/dashboards?draft=1&title=…&metrics=a,b&range=7d. Shown, never saved.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    if (search.get('draft') !== '1') return;
    const metrics = (search.get('metrics') ?? '').split(',').filter(Boolean);
    window.history.replaceState(window.history.state, '', window.location.pathname);
    if (!metrics.length) return;
    startDraft(async () => {
      const result = await draftFromLinkAction({
        title: search.get('title') ?? '',
        metrics,
        range: search.get('range'),
        filters: search.get('filters') ?? undefined,
      });
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      setDraft(result.draft);
    });
  }, []);

  const submit = (value = text) =>
    startDraft(async () => {
      setText(value);
      const result = await draftDashboardAction(value);
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      setDraft(result.draft);
    });

  const create = () =>
    startCreate(async () => {
      if (!draft) return;
      const result = await createDashboardAction({
        name: draft.name,
        templateId: draft.templateId ?? null,
        fields: { filters: draft.filters, widgets: draft.widgets },
      });
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      router.push(`/reports/dashboards/${result.id}?edit=1`);
    });

  return (
    <section
      aria-labelledby="ai-builder-heading"
      className="rounded-xl border bg-card p-4 shadow-xs sm:p-5"
    >
      <h2 id="ai-builder-heading" className="flex items-center gap-2 text-sm font-semibold">
        <Sparkles className="h-4 w-4" aria-hidden /> Describe the dashboard you want
      </h2>
      <form
        className="mt-3 flex flex-col gap-2 sm:flex-row"
        onSubmit={event => {
          event.preventDefault();
          submit();
        }}
      >
        <Input
          value={text}
          maxLength={400}
          onChange={event => setText(event.target.value)}
          placeholder="e.g. Customer impact and SLA for checkout, last 30 days"
          aria-label="Describe the dashboard"
          className="flex-1"
        />
        <Button type="submit" disabled={drafting || text.trim().length < 3}>
          {drafting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Wand2 className="h-4 w-4" aria-hidden />
          )}
          Draft it
        </Button>
      </form>
      {!draft && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {EXAMPLES.map(example => (
            <button
              key={example}
              type="button"
              onClick={() => submit(example)}
              disabled={drafting}
              className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {example}
            </button>
          ))}
        </div>
      )}
      {!aiAvailable && !draft && (
        <p className="mt-2 text-xs text-muted-foreground">
          AI is off in this workspace, so the closest ready-made dashboard is suggested instead.
        </p>
      )}
      {draft && (
        <div className="mt-4 grid gap-4 rounded-lg border bg-muted/30 p-4 sm:grid-cols-[14rem_1fr]">
          <LayoutThumbnail widgets={draft.widgets} />
          <div className="min-w-0 space-y-2">
            <p className="text-xs text-muted-foreground">
              {draft.source === 'ai'
                ? 'Drafted from your description'
                : 'Closest ready-made dashboard'}
            </p>
            <h3 className="font-display text-base font-semibold">{draft.name}</h3>
            <ul className="flex flex-wrap gap-1.5">
              {draft.widgets.map((widget, index) => (
                <li key={index} className="rounded bg-background px-2 py-0.5 text-xs">
                  {getCatalogEntry(widget.metricKey)?.label ?? widget.metricKey}
                </li>
              ))}
            </ul>
            {draft.filters && (
              <p className="text-xs text-muted-foreground">
                Filters: {decodeURIComponent(draft.filters).replace(/&/g, ' · ')}
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" onClick={create} disabled={creating}>
                {creating && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Create and edit
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                Discard
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
