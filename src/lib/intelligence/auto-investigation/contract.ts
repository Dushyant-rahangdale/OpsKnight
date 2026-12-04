import { z } from 'zod/v4';
import { assertSafeRegex } from '../noise-controls/contract';
import { AI_SETTINGS_BOUNDS } from '../ai/contract';

/**
 * Squire auto-investigation: which incidents Squire looks into on its own, how deeply, at what cost and where it
 * posts. Administrators write ordered rules per scope (workspace, team, service); the first enabled rule whose
 * match holds decides. This file is dependency-free (zod only) so the settings UI, the lane and tests share it.
 */

export const POLICY_MODES = ['OFF', 'SHADOW', 'ON'] as const;
export type PolicyMode = (typeof POLICY_MODES)[number];

/** NONE: nothing. EVIDENCE: mapped telemetry, no model. SUMMARY: one synthesis call. INVESTIGATE: the agentic
 * engine seeded with the evidence. ESCALATING: SUMMARY, then INVESTIGATE only when the summary is inconclusive. */
export const DEPTHS = ['NONE', 'EVIDENCE', 'SUMMARY', 'INVESTIGATE', 'ESCALATING'] as const;
export type Depth = (typeof DEPTHS)[number];

/** What made the lane look at the incident. NEW_SIGNAL is the live re-assessment of an earlier run. */
export const TRIGGERS = [
  'CREATED',
  'REOPENED',
  'URGENCY_RAISED',
  'PRIORITY_RAISED',
  'NEW_SIGNAL',
] as const;
export type Trigger = (typeof TRIGGERS)[number];
export const MATCH_TRIGGERS = ['CREATED', 'REOPENED', 'URGENCY_RAISED', 'PRIORITY_RAISED'] as const;
const DEFAULT_TRIGGERS: readonly Trigger[] = MATCH_TRIGGERS;

export const URGENCIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
/** P1–P5 as the classification policy writes them; UNSET when none; OTHER for any other (legacy) string. */
export const PRIORITY_TOKENS = ['P1', 'P2', 'P3', 'P4', 'P5', 'UNSET', 'OTHER'] as const;
export const SEVERITIES = ['critical', 'error', 'warning', 'info'] as const;
export const STORM_ROLES = ['NONE', 'PARENT', 'CHILD'] as const;
export const VISIBILITIES = ['PUBLIC', 'PRIVATE'] as const;

/** Where an alert came from, inferred from the stored payload's `source` (see facts.ts). */
export const ALERT_SOURCES = [
  'BASE14',
  'UPTIME_KUMA',
  'DATADOG',
  'GRAFANA',
  'PROMETHEUS',
  'CLOUDWATCH',
  'AZURE_MONITOR',
  'NEW_RELIC',
  'SENTRY',
  'ELASTIC',
  'DYNATRACE',
  'OTHER',
] as const;
export type AlertSource = (typeof ALERT_SOURCES)[number];

export const EVIDENCE_SIGNALS = [
  'golden',
  'logs',
  'traces',
  'errors',
  'topology',
  'uptime',
  'changes',
] as const;
export type EvidenceSignal = (typeof EVIDENCE_SIGNALS)[number];

// No timeline target: intelligence code never writes incident history (the evidence card is on the incident page).
export const DELIVERY_TARGETS = [
  'WAR_ROOM',
  'ALERT_THREAD',
  'CHANNEL',
  'WEBHOOK',
  'EMAIL',
  'JIRA',
] as const;
export type DeliveryTarget = (typeof DELIVERY_TARGETS)[number];
/** VERDICT: hypothesis titles, confidence and a link (channel-safe). SUMMARY: adds KPI deltas, never raw logs. */
export const CONTENT_LEVELS = ['VERDICT', 'SUMMARY'] as const;
export const UPDATE_MODES = ['POST_ONCE', 'EDIT_IN_PLACE', 'THREAD_UPDATES'] as const;
export const SYNTHESIS_ROUTES = ['CLASSIFY', 'SUMMARIZE', 'DIAGNOSE'] as const;

export const AUTO_INVESTIGATION_LIMITS = {
  maxRules: 50,
  maxExtraction: 50,
  maxListValues: 50,
  maxLabelMatchers: 10,
  /** Incidents replayed by the simulator. */
  simulateMaxIncidents: 2_000,
  simulateMaxDays: 30,
  /** Open incidents considered for re-evaluation per scan. */
  scanBatch: 50,
  /** Classification changes and missed triggers are looked for among incidents opened within this window. */
  scanWindowMs: 24 * 3_600_000,
  /** Model tokens assumed per depth when estimating spend before a run. */
  estimateTokens: { SUMMARY: 8_000, INVESTIGATE: 40_000 },
  /** Blended price used when no spend has been recorded yet (micro-dollars per token, i.e. $6 per MTok). */
  fallbackMicrosPerToken: 6,
  /** Above this many characters an evidence section is cut (the pack is a compact, numeric summary). */
  sectionChars: 2_000,
} as const;

const id = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'Use letters, digits, dashes or underscores');
const shortText = (max: number) => z.string().trim().max(max);

/** `in` keeps only listed values, `notIn` drops listed values; omitted means any. */
const oneOf = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .object({
      in: z.array(z.enum(values)).max(AUTO_INVESTIGATION_LIMITS.maxListValues).optional(),
      notIn: z.array(z.enum(values)).max(AUTO_INVESTIGATION_LIMITS.maxListValues).optional(),
    })
    .strict();
const anyText = z
  .object({
    in: z.array(shortText(128).min(1)).max(AUTO_INVESTIGATION_LIMITS.maxListValues).optional(),
    notIn: z.array(shortText(128).min(1)).max(AUTO_INVESTIGATION_LIMITS.maxListValues).optional(),
  })
  .strict();

const safePattern = shortText(200)
  .min(1)
  .superRefine((pattern, ctx) => {
    try {
      assertSafeRegex(pattern);
    } catch (error) {
      ctx.addIssue({ code: 'custom', message: (error as Error).message });
    }
  });

export const LABEL_OPS = ['eq', 'neq', 'in', 'regex', 'exists', 'absent'] as const;
const labelMatcherSchema = z
  .object({
    /** A canonical alert label key (dotted, as stored on the alert), e.g. `labels.env` or `monitor.type`. */
    key: shortText(64).min(1),
    op: z.enum(LABEL_OPS),
    value: shortText(128).optional(),
    values: z.array(shortText(128)).max(AUTO_INVESTIGATION_LIMITS.maxListValues).optional(),
  })
  .strict()
  .superRefine((matcher, ctx) => {
    if ((matcher.op === 'eq' || matcher.op === 'neq') && matcher.value === undefined)
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'A value is required' });
    if (matcher.op === 'in' && !matcher.values?.length)
      ctx.addIssue({ code: 'custom', path: ['values'], message: 'At least one value is required' });
    if (matcher.op === 'regex') {
      try {
        assertSafeRegex(matcher.value ?? '');
      } catch (error) {
        ctx.addIssue({ code: 'custom', path: ['value'], message: (error as Error).message });
      }
    }
  });
export type LabelMatcher = z.infer<typeof labelMatcherSchema>;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const timeWindowSchema = z
  .object({
    /** IANA time zone, e.g. Europe/Berlin. */
    timezone: shortText(64).min(1).default('UTC'),
    /** 0 = Sunday … 6 = Saturday; omitted = every day. */
    days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    from: z.string().regex(HHMM).default('00:00'),
    to: z.string().regex(HHMM).default('23:59'),
    /** INSIDE: only during the window (e.g. business hours). OUTSIDE: only outside it (nights, weekends). */
    when: z.enum(['INSIDE', 'OUTSIDE']).default('INSIDE'),
  })
  .strict()
  .superRefine((window, ctx) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: window.timezone });
    } catch {
      ctx.addIssue({ code: 'custom', path: ['timezone'], message: 'Unknown time zone' });
    }
  });

export const ruleMatchSchema = z
  .object({
    urgency: oneOf(URGENCIES).optional(),
    priority: oneOf(PRIORITY_TOKENS)
      .extend({ pattern: safePattern.optional() })
      .strict()
      .optional(),
    /** Normalized severity of the incident's highest-severity alert; `raw` matches the provider's own value. */
    severity: oneOf(SEVERITIES).extend({ raw: safePattern.optional() }).strict().optional(),
    source: oneOf(ALERT_SOURCES).optional(),
    services: anyText.optional(),
    /** The business services the incident's service belongs to (services carry no tags of their own). */
    businessServices: anyText.optional(),
    teams: anyText.optional(),
    /** The environment resolved from the alert (extraction rules), e.g. prod. */
    environments: anyText.optional(),
    labels: z.array(labelMatcherSchema).max(AUTO_INVESTIGATION_LIMITS.maxLabelMatchers).optional(),
    /** Omitted: all four. NEW_SIGNAL is not matched: re-assessment follows the rule that ran first. */
    triggers: z.array(z.enum(MATCH_TRIGGERS)).min(1).max(MATCH_TRIGGERS.length).optional(),
    /** Omitted: storm children are skipped (their parent is investigated instead). */
    storm: oneOf(STORM_ROLES).optional(),
    /** Omitted: incidents opened inside a maintenance window are skipped. */
    maintenance: z.enum(['SKIP', 'INCLUDE', 'ONLY']).optional(),
    /** Status-page visibility. Omitted: both (it never gates investigation by default). */
    visibility: oneOf(VISIBILITIES).optional(),
    time: timeWindowSchema.optional(),
  })
  .strict();
export type RuleMatch = z.infer<typeof ruleMatchSchema>;

export const deliverySchema = z
  .object({
    targets: z.array(z.enum(DELIVERY_TARGETS)).max(DELIVERY_TARGETS.length).default(['WAR_ROOM']),
    content: z.enum(CONTENT_LEVELS).default('VERDICT'),
    updates: z.enum(UPDATE_MODES).default('EDIT_IN_PLACE'),
    /** Hypotheses below this confidence are not posted (the in-app note still has them). */
    minConfidence: z.number().min(0).max(1).default(0),
    suppressInconclusive: z.boolean().default(false),
    /** Nothing is posted once the incident is resolved. */
    suppressIfResolved: z.boolean().default(true),
    maxPostsPerHour: z.number().int().min(1).max(60).default(6),
    /** HTTPS endpoint for WEBHOOK; signed with the workspace webhook secret. */
    webhookUrl: z
      .url({ protocol: /^https$/ })
      .max(500)
      .optional(),
    /** For CHANNEL: a Slack channel (id or #name), or a Teams channel with its team and tenant. */
    channel: z
      .object({
        provider: z.enum(['SLACK', 'MICROSOFT_TEAMS']),
        channel: shortText(200).min(1),
        teamId: shortText(200).optional(),
        tenantId: shortText(200).optional(),
      })
      .strict()
      .optional(),
    /** For EMAIL: who gets the verdict (at most 10 addresses). */
    emails: z.array(z.email().max(254)).max(10).optional(),
    /** Chat, email and webhook posts are held back inside this window (the in-app note is always written). */
    quietHours: z
      .object({
        timezone: shortText(64).min(1).default('UTC'),
        from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      })
      .strict()
      .optional(),
    /**
     * Optional message template. Placeholders: {{title}}, {{verdict}}, {{confidence}}, {{signals}}, {{link}},
     * {{depth}}. Only channel-safe values are ever substituted.
     */
    template: shortText(2_000).optional(),
  })
  .strict()
  .superRefine((delivery, ctx) => {
    const need = (target: DeliveryTarget, ok: boolean, path: string, message: string) => {
      if (delivery.targets.includes(target) && !ok)
        ctx.addIssue({ code: 'custom', path: [path], message });
    };
    need(
      'WEBHOOK',
      Boolean(delivery.webhookUrl),
      'webhookUrl',
      'A webhook URL is required for WEBHOOK'
    );
    need('CHANNEL', Boolean(delivery.channel), 'channel', 'A channel is required for CHANNEL');
    need(
      'EMAIL',
      Boolean(delivery.emails?.length),
      'emails',
      'At least one address is required for EMAIL'
    );
    if (
      delivery.channel?.provider === 'MICROSOFT_TEAMS' &&
      (!delivery.channel.teamId || !delivery.channel.tenantId)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['channel'],
        message: 'A Teams channel needs its team id and tenant id',
      });
  });
export type DeliveryPlan = z.infer<typeof deliverySchema>;

/** Responders see Squire start within about half a minute of the incident opening (polling adds up to 5s). */
export const START_DELAY_SECONDS = 20;
/** The earlier default, stored on rules saved before; the simple setup moves those to the new one. */
const PREVIOUS_START_DELAY_SECONDS = 45;

export const ruleActionSchema = z
  .object({
    depth: z.enum(DEPTHS),
    /** Lets grouping and correlation settle and flapping alerts auto-resolve before anything runs. */
    startDelaySeconds: z.number().int().min(0).max(3_600).default(START_DELAY_SECONDS),
    /** Skip when the incident was resolved before the run started. */
    onlyIfStillOpen: z.boolean().default(true),
    reassess: z
      .object({
        /** ON_SIGNAL: after new alerts, notes, status changes or deploys. INTERVAL: every debounce, signals or not. */
        mode: z.enum(['OFF', 'ON_SIGNAL', 'INTERVAL']).default('ON_SIGNAL'),
        debounceMinutes: z.number().int().min(1).max(1_440).default(10),
        /**
         * ON_SIGNAL only: with no new alert or deploy, re-run only when a golden-signal metric moved at least this
         * many percentage points since the last run (0 = any signal is enough).
         */
        minDeltaPct: z.number().min(0).max(10_000).default(0),
        // At most the 12 attempts an investigation note records (PROACTIVE_LIMITS.reassessPerIncidentDaily).
        // At least 1: turning updates off is mode OFF (a 0 cap would be re-queued and skipped forever).
        maxPerDay: z.number().int().min(1).max(12).default(12),
      })
      .strict()
      .default({ mode: 'ON_SIGNAL', debounceMinutes: 10, minDeltaPct: 0, maxPerDay: 12 }),
    budget: z
      .object({
        /**
         * Model tokens one run may use (planning and conclusion). Unset uses the per-question investigation
         * budget in AI settings; either way the lower of the two applies.
         */
        maxTokens: z
          .number()
          .int()
          .min(4_000)
          .max(AI_SETTINGS_BOUNDS.squireQuestionTokenBudget.max)
          .optional(),
        /** Money this rule may spend per UTC day and per calendar month, in US dollars. */
        dailyUsd: z.number().min(0).max(100_000).optional(),
        monthlyUsd: z.number().min(0).max(1_000_000).optional(),
        onExhaustion: z.enum(['DOWNGRADE_TO_EVIDENCE', 'SKIP']).default('DOWNGRADE_TO_EVIDENCE'),
      })
      .strict()
      .default({ onExhaustion: 'DOWNGRADE_TO_EVIDENCE' }),
    /** Planning steps; unset uses the investigation step limit in AI settings, and the lower applies. */
    maxSteps: z
      .number()
      .int()
      .min(1)
      .max(AI_SETTINGS_BOUNDS.squireInvestigationMaxSteps.max)
      .optional(),
    /** The model route the one-call summary uses. */
    synthesisRoute: z.enum(SYNTHESIS_ROUTES).default('SUMMARIZE'),
    /** Model routes the investigation's planner and conclusion use (defaults: CLASSIFY and DIAGNOSE). */
    routes: z
      .object({
        planner: z.enum(SYNTHESIS_ROUTES).optional(),
        diagnosis: z.enum(SYNTHESIS_ROUTES).optional(),
      })
      .strict()
      .optional(),
    evidence: z
      .object({
        signals: z
          .array(z.enum(EVIDENCE_SIGNALS))
          .max(EVIDENCE_SIGNALS.length)
          .default([...EVIDENCE_SIGNALS]),
        /** Minutes before the incident opened that the pack covers (clamped to vendor limits). */
        lookbackMinutes: z.number().int().min(5).max(1_440).default(30),
        /** Compare with the same window a week earlier. */
        baseline: z.boolean().default(true),
      })
      .strict()
      .default({ signals: [...EVIDENCE_SIGNALS], lookbackMinutes: 30, baseline: true }),
    /** A concluded run on a correlated incident (same group, storm or fingerprint) this recent is reused. */
    dedupWindowMinutes: z.number().int().min(0).max(1_440).default(360),
    delivery: deliverySchema.default({
      targets: ['WAR_ROOM'],
      content: 'VERDICT',
      updates: 'EDIT_IN_PLACE',
      minConfidence: 0,
      suppressInconclusive: false,
      suppressIfResolved: true,
      maxPostsPerHour: 6,
    }),
  })
  .strict();
export type RuleAction = z.infer<typeof ruleActionSchema>;

export const ruleSchema = z
  .object({
    id,
    label: shortText(120).min(1),
    enabled: z.boolean().default(true),
    match: ruleMatchSchema.default({}),
    action: ruleActionSchema,
  })
  .strict();
export type AutoInvestigationRule = z.infer<typeof ruleSchema>;

/** Where to find the service, environment or entity in an alert: canonical label keys or payload paths. */
export const EXTRACTION_VARIABLES = ['service', 'env', 'entity'] as const;
export type ExtractionVariable = (typeof EXTRACTION_VARIABLES)[number];
export const extractionRuleSchema = z
  .object({
    /** Only alerts from this source; omitted = every source. */
    source: z.enum(ALERT_SOURCES).optional(),
    variable: z.enum(EXTRACTION_VARIABLES),
    /** Tried in order; the first present wins. Label keys (`labels.service`) or `payload.<path>`. */
    paths: z.array(shortText(128).min(1)).min(1).max(10),
  })
  .strict();
export type ExtractionRule = z.infer<typeof extractionRuleSchema>;

export const definitionSchema = z
  .object({
    rules: z.array(ruleSchema).max(AUTO_INVESTIGATION_LIMITS.maxRules).default([]),
    /** Workspace scope only: overrides of the built-in per-vendor extraction defaults. */
    extraction: z
      .array(extractionRuleSchema)
      .max(AUTO_INVESTIGATION_LIMITS.maxExtraction)
      .default([]),
    /** Workspace scope only: at most this many model-backed runs start per window (storm protection). */
    stormCap: z
      .object({
        maxRuns: z.number().int().min(1).max(1_000).default(30),
        windowMinutes: z.number().int().min(1).max(1_440).default(10),
      })
      .strict()
      .default({ maxRuns: 30, windowMinutes: 10 }),
    /**
     * Money every model-backed run governed by this scope may spend together: a service policy caps its service,
     * a team policy its team's services, the workspace policy everything.
     */
    budget: z
      .object({
        dailyUsd: z.number().min(0).max(100_000).optional(),
        monthlyUsd: z.number().min(0).max(1_000_000).optional(),
      })
      .strict()
      .optional(),
    /**
     * Workspace scope only: discovered binding suggestions at or above this confidence are used before anyone
     * reviews them (shown as suggested). Omitted: suggestions wait for review.
     */
    autoUseSuggestionsAbove: z.number().min(0.5).max(1).optional(),
  })
  .strict()
  .superRefine((definition, ctx) => {
    const seen = new Set<string>();
    definition.rules.forEach((rule, index) => {
      if (seen.has(rule.id))
        ctx.addIssue({
          code: 'custom',
          path: ['rules', index, 'id'],
          message: `Duplicate rule id "${rule.id}"`,
        });
      seen.add(rule.id);
    });
  });
export type AutoInvestigationDefinition = z.infer<typeof definitionSchema>;

export const SCOPE_PATTERN = /^(WORKSPACE|TEAM:[A-Za-z0-9_-]{1,64}|SERVICE:[A-Za-z0-9_-]{1,64})$/;
export type ScopeKey = `WORKSPACE` | `TEAM:${string}` | `SERVICE:${string}`;

export const policyInputSchema = z
  .object({
    scopeKey: z.string().regex(SCOPE_PATTERN, 'Not a valid scope'),
    mode: z.enum(POLICY_MODES),
    inheritParent: z.boolean().default(true),
    definition: definitionSchema,
    /** 0 = the policy must not exist yet. */
    expectedRevision: z.number().int().min(0),
    /**
     * Turning a scope ON normally requires a shadow run first (decisions recorded in SHADOW within 7 days).
     * True skips that check, for example when importing a policy already proven elsewhere.
     */
    /** Accepted for compatibility; a scope no longer needs a shadow run before it is turned on. */
    skipShadowCheck: z.boolean().default(false),
  })
  .strict();
export type PolicyInput = z.infer<typeof policyInputSchema>;

export const parseDefinition = (value: unknown): AutoInvestigationDefinition =>
  definitionSchema.parse(value ?? {});

/** Deeper depths cost more; ESCALATING may reach INVESTIGATE. */
export const DEPTH_RANK: Readonly<Record<Depth, number>> = {
  NONE: 0,
  EVIDENCE: 1,
  SUMMARY: 2,
  ESCALATING: 3,
  INVESTIGATE: 4,
};

export const usesModel = (depth: Depth) =>
  depth === 'SUMMARY' || depth === 'INVESTIGATE' || depth === 'ESCALATING';

/** Tokens assumed before a run, for the pre-flight budget check and the simulator. */
export function estimatedTokens(action: Pick<RuleAction, 'depth' | 'budget'>): number {
  const investigate =
    action.budget.maxTokens ?? AUTO_INVESTIGATION_LIMITS.estimateTokens.INVESTIGATE;
  const summary = AUTO_INVESTIGATION_LIMITS.estimateTokens.SUMMARY;
  if (action.depth === 'SUMMARY') return summary;
  if (action.depth === 'INVESTIGATE') return investigate;
  // Escalating pays for the summary always and for the investigation about half the time.
  if (action.depth === 'ESCALATING') return summary + Math.round(investigate / 2);
  return 0;
}

const rule = (
  ruleId: string,
  label: string,
  match: RuleMatch,
  depth: Depth,
  delivery: Partial<DeliveryPlan> = {}
): AutoInvestigationRule =>
  ruleSchema.parse({ id: ruleId, label, match, action: { depth, delivery } });

/** Starting points for the editor. The administrator still chooses OFF, SHADOW or ON. */
export const POLICY_TEMPLATES: ReadonlyArray<{
  id: string;
  label: string;
  description: string;
  definition: AutoInvestigationDefinition;
}> = [
  {
    id: 'recommended',
    label: 'Recommended tiers',
    description:
      'P1/P2 investigate; high urgency summarises and investigates when inconclusive; medium gets a summary; low gets evidence only. Storm children and maintenance are skipped.',
    definition: parseDefinition({
      rules: [
        rule('p1-p2', 'P1 or P2', { priority: { in: ['P1', 'P2'] } }, 'INVESTIGATE', {
          targets: ['ALERT_THREAD', 'WAR_ROOM'],
        }),
        rule('high', 'High urgency', { urgency: { in: ['HIGH'] } }, 'ESCALATING', {
          targets: ['ALERT_THREAD', 'WAR_ROOM'],
        }),
        rule('medium', 'Medium urgency', { urgency: { in: ['MEDIUM'] } }, 'SUMMARY', {
          targets: ['ALERT_THREAD'],
          suppressInconclusive: true,
        }),
        rule('low', 'Low urgency', { urgency: { in: ['LOW'] } }, 'EVIDENCE', { targets: [] }),
      ],
    }),
  },
  {
    id: 'evidence-only',
    label: 'Evidence only (no AI)',
    description:
      'Every incident gets the mapped telemetry evidence card; no model is ever called. Useful with AI off.',
    definition: parseDefinition({
      rules: [rule('all', 'Every incident', {}, 'EVIDENCE', { targets: [] })],
    }),
  },
  {
    id: 'legacy',
    label: 'Same as the old switch',
    description:
      'What "Investigate high-urgency incidents automatically" did: investigate high urgency, post the verdict in the war room.',
    definition: parseDefinition({
      rules: [
        rule('high', 'High urgency', { urgency: { in: ['HIGH'] } }, 'INVESTIGATE', {
          targets: ['WAR_ROOM'],
        }),
      ],
    }),
  },
];

/** The facts one incident is matched on (built in facts.ts; plain data so the evaluator stays pure). */
export interface AutoInvestigationFacts {
  incidentId: string;
  urgency: (typeof URGENCIES)[number];
  priority: string | null;
  severity: (typeof SEVERITIES)[number] | null;
  rawSeverity: string | null;
  source: AlertSource | null;
  serviceId: string;
  teamId: string | null;
  environment: string | null;
  labels: Readonly<Record<string, string>>;
  trigger: Trigger;
  storm: (typeof STORM_ROLES)[number];
  inMaintenance: boolean;
  visibility: (typeof VISIBILITIES)[number];
  /** Business services the incident's service belongs to. */
  businessServiceIds?: readonly string[];
}

export { DEFAULT_TRIGGERS };

export const TEMPLATE_PLACEHOLDERS = [
  'title',
  'verdict',
  'confidence',
  'signals',
  'link',
  'depth',
] as const;

/**
 * Fills a delivery template. Values are already channel-safe (hypothesis titles, numbers, a link); unknown
 * placeholders are left out. Pure, so the editor previews exactly what will be posted.
 */
export function renderDeliveryTemplate(
  template: string,
  values: Partial<Record<(typeof TEMPLATE_PLACEHOLDERS)[number], string>>
): string {
  return template
    .replace(/\{\{(\w+)\}\}/g, (_match, key: string) =>
      Object.hasOwn(values, key) ? (values[key as keyof typeof values] ?? '') : ''
    )
    .slice(0, 4_000);
}

/**
 * The simple setup (the settings page's main form): one switch, a depth, which incidents and where to post. It is
 * stored as ordinary rules with `quick-` ids, so rules-as-code, the API and every run path stay the same.
 */
export const QUICK_SCOPES = ['ALL', 'HIGH_URGENCY', 'TOP_PRIORITY'] as const;
export const QUICK_DEPTH_VALUES = ['EVIDENCE', 'SUMMARY', 'INVESTIGATE'] as const;
export const quickSetupSchema = z
  .object({
    enabled: z.boolean(),
    depth: z.enum(QUICK_DEPTH_VALUES),
    incidents: z.enum(QUICK_SCOPES),
    /** A full investigation for P1 and P2 even when the depth is lighter. */
    investigateTopPriority: z.boolean(),
    /** Post the brief in the incident's Slack or Teams war room and under the alert notification. */
    postToChat: z.boolean(),
    monthlyUsd: z.number().min(0).max(1_000_000).optional(),
    /** Service ids to cover; omitted means every service. */
    services: z
      .array(shortText(128).min(1))
      .min(1)
      .max(AUTO_INVESTIGATION_LIMITS.maxListValues)
      .optional(),
  })
  .strict();
export type QuickSetup = z.infer<typeof quickSetupSchema>;

export const QUICK_DEFAULTS: QuickSetup = {
  enabled: true,
  depth: 'SUMMARY',
  incidents: 'ALL',
  investigateTopPriority: true,
  postToChat: true,
};

/** The rules a simple setup stands for, merged into the current definition (extraction, storm cap kept). */
export function quickSetupDefinition(
  setup: QuickSetup,
  current: AutoInvestigationDefinition | null
): z.input<typeof definitionSchema> {
  type RuleInput = z.input<typeof ruleSchema>;
  const delivery: NonNullable<RuleInput['action']['delivery']> = {
    targets: setup.postToChat ? ['WAR_ROOM', 'ALERT_THREAD'] : [],
  };
  const services: RuleInput['match'] = setup.services ? { services: { in: setup.services } } : {};
  const top: RuleInput['match'] = { ...services, priority: { in: ['P1', 'P2'] } };
  const match: RuleInput['match'] =
    setup.incidents === 'ALL'
      ? services
      : setup.incidents === 'HIGH_URGENCY'
        ? { ...services, urgency: { in: ['HIGH'] } }
        : top;
  const depth: RuleInput['action']['depth'] = setup.depth;
  const investigate: RuleInput['action']['depth'] = 'INVESTIGATE';
  // Fields edited as code on a quick rule (template, re-assessment, delay…) survive a save here.
  const prior = (id: string) => {
    const action = current?.rules.find(rule => rule.id === id)?.action;
    if (action?.startDelaySeconds !== PREVIOUS_START_DELAY_SECONDS) return action;
    const { startDelaySeconds: _old, ...rest } = action;
    return rest;
  };
  const action = (id: string, ruleDepth: RuleInput['action']['depth']): RuleInput['action'] => ({
    ...prior(id),
    depth: ruleDepth,
    delivery: { ...prior(id)?.delivery, targets: delivery.targets },
  });
  const rules: RuleInput[] = [
    ...(setup.investigateTopPriority && setup.depth !== 'INVESTIGATE'
      ? [
          {
            id: 'quick-top-priority',
            label: 'P1 and P2: full investigation',
            match: top,
            action: action('quick-top-priority', investigate),
          },
        ]
      : []),
    {
      id: 'quick-main',
      label: 'Every matching incident',
      match,
      action: action('quick-main', depth),
    },
  ];
  // The monthly cap is the form's; a daily cap set as code is kept.
  const { monthlyUsd: _previousMonthly, ...kept } = current?.budget ?? {};
  const budget =
    setup.monthlyUsd !== undefined
      ? { ...kept, monthlyUsd: setup.monthlyUsd }
      : Object.keys(kept).length
        ? kept
        : null;
  return {
    ...(current ? { extraction: current.extraction, stormCap: current.stormCap } : {}),
    rules,
    ...(budget ? { budget } : {}),
    // Service names found by discovery are used without review (industry default; overrides stay manual).
    autoUseSuggestionsAbove: current?.autoUseSuggestionsAbove ?? 0.7,
  };
}

/** The simple setup a stored definition came from, or null when its rules were written by hand. */
export function readQuickSetup(
  mode: string | null,
  definition: AutoInvestigationDefinition | null
): QuickSetup | null {
  if (!definition || definition.rules.length === 0) return null;
  if (!definition.rules.every(rule => rule.id.startsWith('quick-'))) return null;
  const main = definition.rules.find(rule => rule.id === 'quick-main');
  if (!main || !['EVIDENCE', 'SUMMARY', 'INVESTIGATE'].includes(main.action.depth)) return null;
  return {
    enabled: mode === 'ON',
    depth: main.action.depth as QuickSetup['depth'],
    incidents: main.match.urgency ? 'HIGH_URGENCY' : main.match.priority ? 'TOP_PRIORITY' : 'ALL',
    investigateTopPriority: definition.rules.some(rule => rule.id === 'quick-top-priority'),
    postToChat: main.action.delivery.targets.length > 0,
    ...(definition.budget?.monthlyUsd !== undefined
      ? { monthlyUsd: definition.budget.monthlyUsd }
      : {}),
    ...(main.match.services?.in?.length ? { services: main.match.services.in } : {}),
  };
}
