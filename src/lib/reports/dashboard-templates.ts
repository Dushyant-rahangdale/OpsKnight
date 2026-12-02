import { getCatalogEntry, type ReportAccess } from './catalog';
import type { GridPosition, WidgetConfig } from './dashboard-model';

/**
 * Ready-made dashboards. They live in code (not the database) so they always use current
 * metric ids; "Use this dashboard" copies one into an ordinary saved dashboard.
 */

export type TemplateWidget = {
  metricKey: string;
  title?: string;
  position: GridPosition;
  config: WidgetConfig;
};

export type DashboardTemplate = {
  id: string;
  name: string;
  description: string;
  /** Who it is for, shown on the gallery card. */
  audience: string;
  icon: string;
  /** Accent for the gallery card; one of the chart palette tokens. */
  accent: 1 | 2 | 3 | 4 | 5 | 6;
  /** Default filters as an analytics query string. */
  filters?: string;
  widgets: TemplateWidget[];
};

type Cell = [metricKey: string, w: number, extra?: { title?: string; config?: WidgetConfig }];

/** Lays out rows of cells left to right; each row is `h` grid rows tall. */
function rows(...spec: Array<[h: number, cells: Cell[]]>): TemplateWidget[] {
  const widgets: TemplateWidget[] = [];
  let y = 0;
  for (const [h, cells] of spec) {
    let x = 0;
    for (const [metricKey, w, extra] of cells) {
      if (!getCatalogEntry(metricKey)) throw new Error(`Template uses unknown metric ${metricKey}`);
      widgets.push({
        metricKey,
        title: extra?.title,
        position: { x, y, w, h },
        config: extra?.config ?? {},
      });
      x += w;
    }
    y += h;
  }
  return widgets;
}

const note = (text: string): Cell => ['note', 12, { config: { text } }];

export const DASHBOARD_TEMPLATES: DashboardTemplate[] = [
  {
    id: 'executive-overview',
    name: 'Executive overview',
    description:
      'Reliability at a glance for leadership: volume, speed, SLA, uptime and customer impact.',
    audience: 'Leadership',
    icon: 'LayoutDashboard',
    accent: 1,
    widgets: rows(
      [
        2,
        [
          ['incidents', 3],
          ['mttaP50', 3],
          ['mttrP50', 3],
          ['ackSla', 3, { config: { viz: 'gauge', target: 95 } }],
        ],
      ],
      [
        2,
        [
          ['uptime', 3, { config: { viz: 'gauge', target: 99.9 } }],
          ['errorBudgetRemaining', 3],
          ['bizImpactHours', 3],
          ['bizDowntimeCost', 3],
        ],
      ],
      [4, [['incidentVolume', 12]]],
      [
        4,
        [
          ['bizImpactRanking', 6],
          ['responseTimes', 6],
        ],
      ]
    ),
  },
  {
    id: 'operations',
    name: 'Operations command',
    description:
      'What needs attention now: open load, escalation depth, hot services and noisy sources.',
    audience: 'SRE & on-call leads',
    icon: 'Activity',
    accent: 2,
    filters: 'range=7d',
    widgets: rows(
      [
        2,
        [
          ['openNow', 3],
          ['incidents', 3],
          ['escalationRate', 3],
          ['afterHoursRate', 3],
        ],
      ],
      [
        4,
        [
          ['incidentVolume', 8],
          ['escalationLevels', 4],
        ],
      ],
      [
        4,
        [
          ['incidentTiming', 6],
          ['noisyServices', 6],
        ],
      ],
      [4, [['serviceTable', 12]]],
      [
        2,
        [
          ['changeLinkedRate', 4],
          ['changes', 4],
          ['alertsPerIncident', 4],
        ],
      ]
    ),
  },
  {
    id: 'sla-slo',
    name: 'SLA & SLO',
    description:
      'Are we keeping our promises? SLA compliance, error budgets and the services at risk.',
    audience: 'Service owners',
    icon: 'ShieldCheck',
    accent: 3,
    widgets: rows(
      [
        2,
        [
          ['ackSla', 3, { config: { viz: 'gauge', target: 95 } }],
          ['resolveSla', 3, { config: { viz: 'gauge', target: 95 } }],
          ['errorBudgetRemaining', 3],
          ['sloBurnAlerts', 3],
        ],
      ],
      [
        2,
        [
          ['servicesOverBudget', 4],
          ['uptime', 4, { config: { viz: 'gauge', target: 99.9 } }],
          ['postmortemRate', 4],
        ],
      ],
      [
        4,
        [
          ['responseTimes', 6],
          ['responseTimesP90', 6],
        ],
      ],
      [4, [['availabilityTable', 12]]],
      [4, [['serviceTable', 12]]]
    ),
  },
  {
    id: 'business-services',
    name: 'Business services',
    description:
      'Customer-facing impact: which business services were hurt, for how long, and what it cost.',
    audience: 'Product & customer teams',
    icon: 'Boxes',
    accent: 4,
    filters: 'range=30d',
    widgets: rows(
      [
        2,
        [
          ['bizImpactedServices', 3],
          ['bizImpactHours', 3],
          ['bizLowestUptime', 3],
          ['bizDowntimeCost', 3],
        ],
      ],
      [4, [['bizImpactRanking', 12]]],
      [5, [['bizScorecard', 12]]]
    ),
  },
  {
    id: 'oncall-health',
    name: 'On-call health',
    description:
      'Is the rota sustainable? Hours on call vs handling, off-hours pages and who carries the load.',
    audience: 'Engineering managers',
    icon: 'HeartPulse',
    accent: 5,
    widgets: rows(
      [
        2,
        [
          ['onCallHours', 3],
          ['handlingHours', 3],
          ['offHoursInterruptions', 3],
          ['overrides', 3],
        ],
      ],
      [
        4,
        [
          ['interruptionsTrend', 6],
          ['escalationLevels', 6],
        ],
      ],
      [5, [['responderLoad', 12]]],
      [4, [['incidentTiming', 12]]]
    ),
  },
  {
    id: 'noise-aiops',
    name: 'Noise & AIOps',
    description:
      'How much noise the platform absorbs before it reaches a person, and where it comes from.',
    audience: 'Platform & SRE',
    icon: 'Filter',
    accent: 6,
    widgets: rows(
      [
        2,
        [
          ['pagesAvoided', 3],
          ['compressionRatio', 3],
          ['alertsPerIncident', 3],
          ['autoResolvedRate', 3],
        ],
      ],
      [
        2,
        [
          ['shadowWouldAvoid', 4],
          ['falseGroupRate', 4],
          ['heartbeatsMissing', 4],
        ],
      ],
      [
        4,
        [
          ['suppressedBySource', 6],
          ['noisyServices', 6],
        ],
      ],
      [4, [['recurringIncidents', 12]]]
    ),
  },
  {
    id: 'ai-automation',
    name: 'AI & automation',
    description:
      'Is Squire helping and is automation doing the work? Insight coverage, acceptance and runbook success.',
    audience: 'Platform owners',
    icon: 'Sparkles',
    accent: 1,
    widgets: rows(
      [
        2,
        [
          ['insightCoverage', 3],
          ['timeToFirstInsight', 3],
          ['findingAcceptance', 3],
          ['triageAcceptance', 3],
        ],
      ],
      [
        2,
        [
          ['runbookRuns', 3],
          ['runbookSuccessRate', 3, { config: { viz: 'gauge', target: 95 } }],
          ['automatedRunShare', 3],
          ['squireHelpful', 3],
        ],
      ],
      [
        4,
        [
          ['runbookOutcomes', 6],
          ['runbookTable', 6],
        ],
      ],
      [4, [['aiTokens', 12]]]
    ),
  },
  {
    id: 'reliability-learning',
    name: 'Reliability learning',
    description:
      'Are we learning from incidents? Postmortems, action items and what keeps coming back.',
    audience: 'Engineering leadership',
    icon: 'GraduationCap',
    accent: 2,
    filters: 'range=90d',
    widgets: rows(
      [
        2,
        [
          ['postmortemRate', 3, { config: { viz: 'gauge', target: 90 } }],
          ['actionItemsOpen', 3],
          ['actionItemsOverdue', 3],
          ['actionItemsCompleted', 3],
        ],
      ],
      [
        5,
        [
          ['recurringIncidents', 6],
          ['riskiestChanges', 6],
        ],
      ],
      [4, [['incidentVolume', 12]]]
    ),
  },
  {
    id: 'customer-comms',
    name: 'Customer communication',
    description:
      'How well customers hear from you: status page reach, updates published and delivery health.',
    audience: 'Support & comms',
    icon: 'Megaphone',
    accent: 3,
    widgets: rows(
      [
        2,
        [
          ['statusSubscribers', 3],
          ['statusNewSubscribers', 3],
          ['statusBounceRate', 3],
          ['statusAnnouncements', 3],
        ],
      ],
      [
        2,
        [
          ['bizImpactedServices', 4],
          ['bizImpactHours', 4],
          ['openNow', 4],
        ],
      ],
      [4, [['bizImpactRanking', 12]]]
    ),
  },
  {
    id: 'platform-usage',
    name: 'Platform usage',
    description:
      'For administrators: AI assistant traffic over MCP, AI token use and automation volume.',
    audience: 'Administrators',
    icon: 'Server',
    accent: 4,
    widgets: rows(
      [
        2,
        [
          ['mcpCalls', 3],
          ['mcpErrorRate', 3],
          ['mcpLatencyP95', 3],
          ['runbookRuns', 3],
        ],
      ],
      [
        4,
        [
          ['mcpByTool', 6],
          ['aiTokens', 6],
        ],
      ],
      [1, [note('MCP and AI numbers are workspace-wide and visible to administrators only.')]]
    ),
  },
];

export function getTemplate(id: string): DashboardTemplate | undefined {
  return DASHBOARD_TEMPLATES.find(template => template.id === id);
}

/** Widgets the viewer may see; a template is offered only when most of it would render. */
export function templateAccess(template: DashboardTemplate): ReportAccess[] {
  return [
    ...new Set(
      template.widgets.map(widget => getCatalogEntry(widget.metricKey)?.access ?? 'reader')
    ),
  ];
}

/** Time windows the dashboard selector offers, in days. */
export const DASHBOARD_WINDOW_DAYS = [1, 3, 7, 14, 30, 60, 90] as const;

/** The `window` query param as one of the offered windows; anything else falls back to 7 days. */
export function parseDashboardWindow(value: string | undefined): number {
  const days = Number(value);
  return (DASHBOARD_WINDOW_DAYS as readonly number[]).includes(days) ? days : 7;
}
