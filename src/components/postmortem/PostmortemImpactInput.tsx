'use client';

import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/shadcn/card';

export type ImpactMetrics = {
  usersAffected?: number;
  downtimeMinutes?: number;
  errorRate?: number;
  servicesAffected?: string[];
  slaBreaches?: number;
  revenueImpact?: number;
  apiErrors?: number;
  performanceDegradation?: number;
};

interface PostmortemImpactInputProps {
  metrics: ImpactMetrics;
  onChange: (metrics: ImpactMetrics) => void;
  embedded?: boolean;
}

export default function PostmortemImpactInput({
  metrics,
  onChange,
  embedded = false,
}: PostmortemImpactInputProps) {
  const updateMetric = <K extends keyof ImpactMetrics>(key: K, value: ImpactMetrics[K]) => {
    onChange({ ...metrics, [key]: value });
  };

  const updateServicesAffected = (value: string) => {
    const services = value
      .split(',')
      .map(s => s.trim())
      .filter(s => s.length > 0);
    updateMetric('servicesAffected', services);
  };

  const fieldsGrid = (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-1.5">
        <Label htmlFor="pm-impact-users">Users Affected</Label>
        <Input
          id="pm-impact-users"
          type="number"
          min="0"
          placeholder="0"
          className="tabular-nums"
          value={metrics.usersAffected?.toString() || ''}
          onChange={e =>
            updateMetric('usersAffected', e.target.value ? parseInt(e.target.value) : undefined)
          }
        />
        <p className="text-xs text-muted-foreground">Impacted users</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pm-impact-downtime">Downtime (min)</Label>
        <Input
          id="pm-impact-downtime"
          type="number"
          min="0"
          placeholder="0"
          className="tabular-nums"
          value={metrics.downtimeMinutes?.toString() || ''}
          onChange={e =>
            updateMetric('downtimeMinutes', e.target.value ? parseInt(e.target.value) : undefined)
          }
        />
        <p className="text-xs text-muted-foreground">Total downtime duration</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pm-impact-error-rate">Error Rate (%)</Label>
        <Input
          id="pm-impact-error-rate"
          type="number"
          min="0"
          placeholder="0"
          step="0.1"
          className="tabular-nums"
          value={metrics.errorRate?.toString() || ''}
          onChange={e =>
            updateMetric('errorRate', e.target.value ? parseFloat(e.target.value) : undefined)
          }
        />
        <p className="text-xs text-muted-foreground">Peak error percentage</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pm-impact-api-errors">API Errors</Label>
        <Input
          id="pm-impact-api-errors"
          type="number"
          min="0"
          placeholder="0"
          className="tabular-nums"
          value={metrics.apiErrors?.toString() || ''}
          onChange={e =>
            updateMetric('apiErrors', e.target.value ? parseInt(e.target.value) : undefined)
          }
        />
        <p className="text-xs text-muted-foreground">Total failed API requests</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pm-impact-sla">SLA Breaches</Label>
        <Input
          id="pm-impact-sla"
          type="number"
          min="0"
          placeholder="0"
          className="tabular-nums"
          value={metrics.slaBreaches?.toString() || ''}
          onChange={e =>
            updateMetric('slaBreaches', e.target.value ? parseInt(e.target.value) : undefined)
          }
        />
        <p className="text-xs text-muted-foreground">SLA threshold violations</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pm-impact-perf">Degradation (%)</Label>
        <Input
          id="pm-impact-perf"
          type="number"
          min="0"
          placeholder="0"
          step="0.1"
          className="tabular-nums"
          value={metrics.performanceDegradation?.toString() || ''}
          onChange={e =>
            updateMetric(
              'performanceDegradation',
              e.target.value ? parseFloat(e.target.value) : undefined
            )
          }
        />
        <p className="text-xs text-muted-foreground">Latency or throughput drop</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pm-impact-revenue">Revenue Impact ($)</Label>
        <Input
          id="pm-impact-revenue"
          type="number"
          min="0"
          placeholder="0"
          step="0.01"
          className="tabular-nums"
          value={metrics.revenueImpact?.toString() || ''}
          onChange={e =>
            updateMetric('revenueImpact', e.target.value ? parseFloat(e.target.value) : undefined)
          }
        />
        <p className="text-xs text-muted-foreground">Estimated cost (optional)</p>
      </div>
      <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
        <Label htmlFor="pm-impact-services">Services Affected</Label>
        <Input
          id="pm-impact-services"
          placeholder="api-gateway, postgres"
          value={metrics.servicesAffected?.join(', ') || ''}
          onChange={e => updateServicesAffected(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">Comma-separated service names</p>
      </div>
    </div>
  );

  if (embedded) return fieldsGrid;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Impact Assessment</CardTitle>
      </CardHeader>
      <CardContent>{fieldsGrid}</CardContent>
    </Card>
  );
}
