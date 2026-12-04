import SquireMarkdown from '@/components/squire/SquireMarkdown';
import { correlationLines } from '@/lib/intelligence/auto-investigation/correlate';
import { capabilityStatus } from '@/lib/intelligence/auto-investigation/readiness';
import type { EvidencePack } from '@/lib/intelligence/auto-investigation/evidence';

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
      <p className="text-xs text-muted-foreground">
        Coverage: {pack.sections.filter(section => section.status === 'ok').length} read ·{' '}
        {pack.sections.filter(section => section.status === 'empty').length} empty ·{' '}
        {pack.sections.filter(section => section.status === 'error').length} failed ·{' '}
        {pack.sections.filter(section => section.status === 'skipped').length} skipped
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
                <span className="flex flex-wrap items-baseline gap-2 text-xs">
                  {section.link && /^https?:\/\//.test(section.link) && (
                    <a
                      href={section.link}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="underline underline-offset-4"
                    >
                      Open
                    </a>
                  )}
                  <span className={`text-xs ${STATUS_CLASS[section.status] ?? ''}`}>
                    {pack.sections.length && capabilityStatus(section)}
                    {section.coverage === 'partial' ? ' · partial coverage' : ''}
                    {section.scopeVerified === false ? ' · environment unverified' : ''}
                    {section.binding === 'INFERRED' ? ' · matched automatically' : ''}
                    {section.binding === 'DISCOVERED' ? ' · suggested binding' : ''}
                  </span>
                </span>
              </div>
              {section.metric && (
                <p className="flex flex-wrap gap-x-3 text-xs tabular-nums">
                  <span>
                    mean {section.metric.mean ?? 'n/a'} {section.unit}
                  </span>
                  <span>
                    last {section.metric.last ?? 'n/a'} {section.unit}
                  </span>
                  <span>
                    max {section.metric.max ?? 'n/a'} {section.unit}
                  </span>
                  {delta(section.metric.deltaPct)}
                  {section.metric.onsetDeltaPct !== null &&
                    section.metric.onsetDeltaPct !== undefined && (
                      <span>
                        since onset {section.metric.onsetDeltaPct >= 0 ? '+' : ''}
                        {section.metric.onsetDeltaPct}%
                      </span>
                    )}
                  {section.metric.anomalyScore !== null &&
                    section.metric.anomalyScore !== undefined && (
                      <span
                        className={
                          Math.abs(section.metric.anomalyScore) >= 3
                            ? 'text-status-elevated-deep'
                            : undefined
                        }
                      >
                        anomaly {section.metric.anomalyScore}
                      </span>
                    )}
                </p>
              )}
              {(!section.metric ||
                section.recipeId === 'kpis' ||
                section.coverage === 'partial' ||
                section.scopeVerified === false) && (
                <p className="whitespace-pre-wrap wrap-break-word text-xs text-muted-foreground">
                  {section.summary}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {correlationLines(pack).length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {correlationLines(pack).map(line => (
            <li key={line}>
              <SquireMarkdown
                text={line}
                allowed={pack.sections.flatMap(section => (section.link ? [section.link] : []))}
              />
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
