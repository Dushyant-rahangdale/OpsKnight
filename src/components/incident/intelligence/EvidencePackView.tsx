import type { EvidencePack } from '@/lib/intelligence/auto-investigation/evidence';

const STATUS_LABEL: Record<string, string> = {
  ok: 'Read',
  empty: 'No data',
  error: 'Failed',
  skipped: 'Skipped',
};

const STATUS_CLASS: Record<string, string> = {
  ok: 'text-status-ok-deep',
  empty: 'text-muted-foreground',
  error: 'text-status-critical-deep',
  skipped: 'text-muted-foreground',
};

function delta(value: number | null | undefined) {
  if (value === null || value === undefined) return null;
  const up = value >= 0;
  return (
    <span className={up ? 'text-status-elevated-deep' : 'text-status-ok-deep'}>
      {up ? '+' : ''}
      {value}% vs last week
    </span>
  );
}

/**
 * The telemetry evidence pack: what each mapped recipe read, numeric first, and what could not be read. Plain
 * markup with no client state, so server pages and client previews share it.
 */
export function EvidencePackView({ pack }: { pack: EvidencePack }) {
  const resolved = [
    pack.resolution.service ? `service ${pack.resolution.service}` : null,
    pack.resolution.env ? `environment ${pack.resolution.env}` : null,
  ].filter(Boolean);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted-foreground">
        {new Date(pack.window.start).toLocaleString()} –{' '}
        {new Date(pack.window.end).toLocaleString()}
        {resolved.length ? ` · ${resolved.join(', ')}` : ''}
      </p>
      {pack.sections.length === 0 ? (
        <p className="text-muted-foreground">Nothing could be read for this incident.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {pack.sections.map(section => (
            <li
              key={`${section.connection?.id ?? 'opsknight'}:${section.recipeId}`}
              className="space-y-1 p-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{section.label}</span>
                <span className={`text-xs ${STATUS_CLASS[section.status] ?? ''}`}>
                  {STATUS_LABEL[section.status] ?? section.status}
                  {section.binding === 'INFERRED' ? ' · from the alert' : ''}
                  {section.binding === 'DISCOVERED' ? ' · suggested binding' : ''}
                </span>
              </div>
              {section.metric && (
                <p className="flex flex-wrap gap-x-3 text-xs tabular-nums">
                  <span>mean {section.metric.mean ?? 'n/a'}</span>
                  <span>last {section.metric.last ?? 'n/a'}</span>
                  <span>max {section.metric.max ?? 'n/a'}</span>
                  {delta(section.metric.deltaPct)}
                </p>
              )}
              {!section.metric && (
                <p className="whitespace-pre-wrap wrap-break-word text-xs text-muted-foreground">
                  {section.summary}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {pack.missing.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium">Not read</p>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            {pack.missing.map((gap, index) => (
              <li key={`${gap.reason}:${index}`}>{gap.detail}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
