'use client';

import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { notify } from '@/lib/toast';

/**
 * Native controls styled like the shadcn `Input` (same height, border, radius and focus ring), for the
 * server-action forms whose `<select>`/`<input>` post straight into `FormData`. 44 px tall and 16 px
 * text on phones (no iOS zoom), compact from `sm` up.
 */
export const fieldClass =
  'min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base text-foreground ring-offset-background placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive sm:min-h-10 md:text-sm';
export const labelClass = 'text-sm font-medium';

/**
 * Result of a server action. Success is a toast plus a polite status region that is always mounted
 * (screen readers do not reliably announce a region inserted already holding its text). Failures stay
 * inline next to the form as `role="alert"`, so the user sees what to fix where they are.
 */
export function ActionMessage({ state }: { state: { message: string; ok: boolean } }) {
  const success = state.ok && state.message ? state.message : '';
  const failure = !state.ok && state.message ? state.message : '';
  const toasted = useRef<typeof state | null>(null);
  useEffect(() => {
    // Each submission returns a new state object; toast it once.
    if (!success || toasted.current === state) return;
    toasted.current = state;
    notify.success(success);
  }, [state, success]);
  // A conflict ("changed since you opened the page") or a failed save is fixed by reloading: offer it.
  const stale = /refresh|reload/i.test(failure);
  return (
    <>
      {/* Always mounted so screen readers announce it, and visible so a save is never easy to miss. */}
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className={success ? 'flex items-center gap-1.5 text-sm text-muted-foreground' : 'sr-only'}
      >
        {success && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
        {success}
      </p>
      {failure && (
        <p role="alert" className="flex flex-wrap items-center gap-x-3 text-sm text-destructive">
          <span>{failure}</span>
          {stale && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-11 rounded-md px-2 font-medium underline sm:min-h-8"
            >
              Reload the page
            </button>
          )}
        </p>
      )}
    </>
  );
}

/**
 * Shown to people who can read a settings page but not change it. Controls stay visible so they can see how
 * it is set up; this says why they do nothing and who can change it.
 */
export function ViewOnlyNotice({ what = 'these settings' }: { what?: string }) {
  return (
    <p role="note" className="rounded-md border border-border bg-muted p-3 text-sm text-foreground">
      You can look at {what} but not change them. Ask an administrator to make a change.
    </p>
  );
}

/**
 * "You have unsaved changes", for a settings form. Put it inside the form: it listens for edits to the fields
 * around it, shows a quiet line until a save succeeds (pass the form's action state), and warns before the tab is
 * closed while something is unsaved. A save that fails keeps the line, because nothing was saved.
 */
export function UnsavedNotice({ state }: { state: { message: string; ok: boolean } }) {
  const marker = useRef<HTMLSpanElement>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const form = marker.current?.closest('form');
    if (!form) return;
    const edit = () => setDirty(true);
    form.addEventListener('input', edit);
    form.addEventListener('change', edit);
    return () => {
      form.removeEventListener('input', edit);
      form.removeEventListener('change', edit);
    };
  }, []);
  // Only a successful save clears it. A failed one keeps the edits, and React resets the form's own fields after
  // every action, so a reset event is no sign that anything was saved. (Adjusted while rendering, the way React
  // recommends for state that follows a prop.)
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state.ok && state.message) setDirty(false);
  }
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  return (
    <span ref={marker}>
      {dirty && (
        <span
          role="status"
          className="inline-flex items-center gap-1.5 rounded-md border border-status-elevated/30 bg-status-elevated-soft px-2.5 py-1 text-xs font-medium text-status-elevated-deep dark:bg-status-elevated/15 dark:text-amber-300"
        >
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-elevated"
            aria-hidden="true"
          />
          You have unsaved changes.
        </span>
      )}
    </span>
  );
}
