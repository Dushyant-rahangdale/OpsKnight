import AuthBrand from '@/components/auth/AuthBrand';
import type { ReactNode } from 'react';
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { friendlyMcpError } from '@/lib/mcp/auth/friendly-error';
import { MCP_DOCS_LINKS } from '@/lib/mcp/docs-links';
import { mcpHref } from '@/app/(app)/settings/integrations/mcp/list-params';
import { MCP_DEVICE_CONSENT_WARNING } from '../consent/ConsentView';

export type McpDeviceViewState =
  /** Type or confirm the code shown on the device. `error` is a known code from the last try. */
  | { kind: 'enter'; userCode: string; error: string | null; signedInAs: string }
  | { kind: 'approved' }
  | { kind: 'denied' }
  /** Device sign-in cannot be used at all (turned off, inactive account). */
  | { kind: 'unavailable'; code: string };

type Props = {
  state: McpDeviceViewState;
  /** Confirms the code; never called for a prefilled code until the person clicks Continue. */
  action: (form: FormData) => Promise<void>;
};

function Shell({ children }: { children: ReactNode }) {
  return (
    <main
      id="mcp-consent"
      className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-8 font-sans text-foreground sm:px-6 sm:py-12"
    >
      <div className="w-full max-w-md space-y-6 min-[1440px]:max-w-lg">
        <AuthBrand />
        <section
          aria-labelledby="mcp-device-title"
          className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-7"
        >
          {children}
        </section>
      </div>
    </main>
  );
}

const titleClass = 'flex items-center gap-2 font-display font-bold tracking-tight text-foreground';

/** The device sign-in page outside the consent step. Pure presentation. */
export default function DeviceView({ state, action }: Props) {
  if (state.kind === 'approved' || state.kind === 'denied') {
    const approved = state.kind === 'approved';
    return (
      <Shell>
        <h1 id="mcp-device-title" className={titleClass}>
          {approved ? (
            <CheckCircle2
              className="h-6 w-6 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
          ) : (
            <XCircle className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          )}
          {approved ? 'Device connected' : 'Sign-in cancelled'}
        </h1>
        <p role="status" className="text-sm text-muted-foreground">
          {approved
            ? 'Return to your device; it finishes signing in within a few seconds. You can close this page.'
            : 'Nothing was connected. You can close this page.'}
        </p>
        {approved && (
          <p className="text-xs text-muted-foreground">
            You can{' '}
            <a
              href={mcpHref({ tab: 'connections' })}
              className="font-medium text-foreground underline underline-offset-2"
            >
              disconnect it any time
            </a>{' '}
            in Settings → Integrations & ChatOps → MCP (AI Assistants).
          </p>
        )}
      </Shell>
    );
  }
  if (state.kind === 'unavailable') {
    const { title, body } = friendlyMcpError(state.code);
    return (
      <Shell>
        <h1 id="mcp-device-title" className={titleClass}>
          {title}
        </h1>
        <p role="alert" className="text-sm text-muted-foreground">
          {body}
        </p>
        <a
          href={MCP_DOCS_LINKS.troubleshooting}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs font-medium underline underline-offset-2"
        >
          Troubleshooting guide
        </a>
      </Shell>
    );
  }
  const problem = state.error ? friendlyMcpError(state.error) : null;
  const prefilled = state.userCode !== '';
  return (
    <Shell>
      <div className="space-y-1.5">
        <h1 id="mcp-device-title" className={titleClass}>
          Connect a device
        </h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Signed in as{' '}
          <strong className="font-semibold wrap-anywhere text-foreground">
            {state.signedInAs}
          </strong>
          .{' '}
          {prefilled
            ? 'Check that this code matches the one shown on your device, then choose Continue.'
            : 'Enter the code shown on your device.'}
        </p>
      </div>
      <div
        role="note"
        className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{MCP_DEVICE_CONSENT_WARNING} Never enter a code someone else sent you.</span>
      </div>
      {problem && (
        <p
          role="alert"
          data-testid="mcp-device-error"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
        >
          <strong className="font-semibold">{problem.title}.</strong> {problem.body}
        </p>
      )}
      <form action={action} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="mcp-device-code" className="text-sm font-medium text-foreground">
            Code
          </label>
          <input
            id="mcp-device-code"
            name="user_code"
            defaultValue={state.userCode}
            required
            maxLength={16}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="BCDF-GHJK"
            aria-describedby="mcp-device-code-help"
            className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-center font-mono text-xl uppercase tracking-[0.3em] text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          />
          <p id="mcp-device-code-help" className="text-xs text-muted-foreground">
            Eight letters; capitals and the dash are optional.
          </p>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex h-10 items-center justify-center rounded-xl bg-primary px-5 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            Continue
          </button>
        </div>
      </form>
    </Shell>
  );
}
