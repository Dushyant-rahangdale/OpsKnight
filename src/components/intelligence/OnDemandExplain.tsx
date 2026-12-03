'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

/**
 * A button that asks one on-demand helper and shows its answer below: the plain-language phrasing when an AI
 * provider wrote one, and the deterministic text always. Nothing is requested until a person clicks.
 */
export default function OnDemandExplain({
  label,
  load,
}: {
  label: string;
  /** A server action, already bound to its subject. */
  load: () => Promise<OnDemandDetail | null>;
}) {
  const panelId = useId();
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle');
  const [answer, setAnswer] = useState<OnDemandDetail | null>(null);

  const ask = () => {
    if (state === 'loading') return;
    setState('loading');
    load()
      .then(setAnswer)
      .catch(() => setAnswer(null))
      .finally(() => setState('done'));
  };

  return (
    <div className="space-y-2 text-xs" data-testid="on-demand-explain">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 gap-1.5"
        aria-controls={panelId}
        aria-expanded={state !== 'idle'}
        disabled={state === 'loading'}
        onClick={ask}
      >
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </Button>
      {state !== 'idle' && (
        <div
          id={panelId}
          aria-live="polite"
          className="space-y-1 rounded-lg border bg-muted/30 p-3 text-muted-foreground"
        >
          {state === 'loading' && <p>Working it out…</p>}
          {state === 'done' && !answer && <p>Nothing more to add right now.</p>}
          {answer?.phrasing ? (
            <>
              <p className="text-foreground">{answer.phrasing}</p>
              <p className="text-2xs">
                Written by AI from the facts below. Check them before acting.
              </p>
              {/* The facts behind the phrasing, folded so the same numbers are not read twice. */}
              <details>
                <summary className="cursor-pointer select-none">Show the facts</summary>
                <p className="mt-1">{answer.detail}</p>
              </details>
            </>
          ) : (
            answer && <p>{answer.detail}</p>
          )}
          {answer?.links?.length ? (
            <ul className="space-y-1 pt-1">
              {answer.links.map(link => (
                <li key={link.href + link.label}>
                  <Link
                    href={link.href}
                    className="inline-flex min-h-11 items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline sm:min-h-0"
                  >
                    {link.label}
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
}
