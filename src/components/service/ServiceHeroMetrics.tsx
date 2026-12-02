import { AlertCircle, AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/shadcn/badge';

export type ServiceHealth = 'OPERATIONAL' | 'DEGRADED' | 'CRITICAL' | 'UNKNOWN';

/** Header figures, already formatted; they stream in after the rest of the page. */
export type ServiceHeroFigures = {
  status: ServiceHealth;
  availability: string;
  mttr: string;
  incidentsPerMonth: string;
  slaCompliance: string;
};

export type ServiceHeroFigure = Exclude<keyof ServiceHeroFigures, 'status'>;

/** Holds the stat's line while its figure loads. */
export function HeroFigureSkeleton() {
  return (
    <span className="inline-flex h-5 items-center" role="status">
      <span className="h-4 w-12 rounded bg-muted motion-safe:animate-pulse" aria-hidden="true" />
      <span className="sr-only">Loading</span>
    </span>
  );
}

export async function HeroFigure({
  figures,
  name,
}: {
  figures: Promise<ServiceHeroFigures>;
  name: ServiceHeroFigure;
}) {
  return (await figures)[name];
}

const STATUS_BADGE = {
  OPERATIONAL: { variant: 'success', Icon: CheckCircle2, label: 'Operational' },
  DEGRADED: { variant: 'warning', Icon: AlertTriangle, label: 'Degraded' },
  CRITICAL: { variant: 'danger', Icon: XCircle, label: 'Critical' },
  UNKNOWN: { variant: 'secondary', Icon: AlertCircle, label: 'Unavailable' },
} as const;

export async function ServiceStatusBadge({ figures }: { figures: Promise<ServiceHeroFigures> }) {
  const { variant, Icon, label } = STATUS_BADGE[(await figures).status];
  return (
    <Badge variant={variant} size="xs" className="gap-1 font-semibold uppercase">
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
    </Badge>
  );
}

export function ServiceStatusBadgeSkeleton() {
  return (
    <span
      role="status"
      className="inline-flex h-5 w-24 rounded-full bg-primary-foreground/15 motion-safe:animate-pulse"
    >
      <span className="sr-only">Loading health</span>
    </span>
  );
}
