type Schema = Record<string, unknown>;
const string: Schema = { type: 'string' };
const nullableString: Schema = { type: ['string', 'null'] };
const integer: Schema = { type: 'integer' };
const nullableNumber: Schema = { type: ['number', 'null'] };
const date: Schema = { type: 'string', format: 'date-time' };
const scopeKey: Schema = {
  type: 'string',
  pattern: '^(WORKSPACE|TEAM:[A-Za-z0-9_-]{1,64}|SERVICE:[A-Za-z0-9_-]{1,64})$',
};
const mode: Schema = { type: 'string', enum: ['OFF', 'SHADOW', 'ON'] };
/** Rules, extraction, storm cap and budgets; validated in full by the server (see the guide). */
const definition: Schema = {
  type: 'object',
  properties: {
    rules: { type: 'array', maxItems: 50, items: { type: 'object' } },
    extraction: { type: 'array', maxItems: 50, items: { type: 'object' } },
    stormCap: { type: 'object' },
    budget: { type: 'object' },
    autoUseSuggestionsAbove: { type: 'number' },
  },
};
const object = (
  properties: Record<string, Schema>,
  required = Object.keys(properties)
): Schema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const AUTO_INVESTIGATION_SCHEMAS: Record<string, Schema> = {
  AutoInvestigationPolicy: object({
    id: string,
    scopeKey,
    mode,
    inheritParent: { type: 'boolean' },
    revision: integer,
    definition,
    updatedAt: date,
    updatedById: nullableString,
  }),
  AutoInvestigationPolicyVersion: object({
    revision: integer,
    mode,
    inheritParent: { type: 'boolean' },
    rules: integer,
    createdAt: date,
    createdById: nullableString,
    definition,
  }),
  AutoInvestigationSimulation: {
    type: 'object',
    properties: {
      days: integer,
      incidents: integer,
      truncated: { type: 'boolean' },
      rules: { type: 'array', items: { type: 'object' } },
      byDepth: { type: 'object' },
      unmatched: integer,
      outOfScope: integer,
      estimatedUsd: { type: 'number' },
    },
  },
  AutoInvestigationDecision: {
    type: 'object',
    properties: {
      id: string,
      incidentId: string,
      createdAt: date,
      scopeKey: nullableString,
      ruleId: nullableString,
      mode,
      trigger: string,
      depth: string,
      ranDepth: nullableString,
      outcome: string,
      costMicros: { type: ['integer', 'null'] },
      evidenceMs: { type: ['integer', 'null'] },
      feedback: nullableString,
    },
  },
  AutoInvestigationQuality: {
    type: 'object',
    properties: {
      days: integer,
      runs: integer,
      modelRuns: integer,
      timeToEvidenceP50: nullableNumber,
      timeToEvidenceP95: nullableNumber,
      inconclusiveRate: nullableNumber,
      helpfulRate: nullableNumber,
      costMicros: integer,
      cacheReadRatio: nullableNumber,
    },
  },
  TelemetryBinding: {
    type: 'object',
    properties: {
      id: string,
      serviceId: string,
      connectionId: string,
      environment: string,
      selector: { type: 'object' },
      recipes: { type: ['array', 'null'], items: { type: 'object' } },
      enabled: { type: 'boolean' },
      source: string,
      confidence: nullableNumber,
      reviewed: { type: 'boolean' },
      revision: integer,
    },
  },
  DeletedResult: object({ deleted: { type: 'boolean' } }),
};

const policyBody = object(
  {
    scopeKey,
    mode,
    inheritParent: { type: 'boolean' },
    definition,
    expectedRevision: { type: 'integer', minimum: 0 },
    skipShadowCheck: { type: 'boolean' },
  },
  ['scopeKey', 'mode', 'definition', 'expectedRevision']
);

export const AUTO_INVESTIGATION_OPERATIONS: {
  method: 'get' | 'post' | 'put' | 'delete';
  path: string;
  summary: string;
  description?: string;
  query?: Record<string, Schema>;
  body?: Schema;
}[] = [
  {
    method: 'get',
    path: '/settings/auto-investigation/policies',
    summary: 'List Squire auto-investigation policies',
    description:
      'Administrators only. Workspace, team and service scopes with their rules and revision.',
  },
  {
    method: 'put',
    path: '/settings/auto-investigation/policies',
    summary: 'Create or replace one scope’s auto-investigation policy',
    description:
      'Compare-and-set on expectedRevision (0 = new). Turning a scope ON requires a recent shadow run unless skipShadowCheck is true. Audited; every revision is kept.',
    body: policyBody,
  },
  {
    method: 'delete',
    path: '/settings/auto-investigation/policies',
    summary: 'Remove one scope’s auto-investigation policy',
    query: { scopeKey, expectedRevision: { type: 'integer', minimum: 1 } },
  },
  {
    method: 'get',
    path: '/settings/auto-investigation/policies/history',
    summary: 'List the saved revisions of one policy',
    query: { scopeKey, limit: { type: 'integer', minimum: 1, maximum: 100 } },
  },
  {
    method: 'post',
    path: '/settings/auto-investigation/policies/rollback',
    summary: 'Restore an earlier policy revision as a new one',
    body: object({
      scopeKey,
      revision: { type: 'integer', minimum: 1 },
      expectedRevision: { type: 'integer', minimum: 1 },
    }),
  },
  {
    method: 'post',
    path: '/settings/auto-investigation/simulate',
    summary: 'Replay recent incidents through a candidate policy',
    description:
      'Read-only: matched rules, depths and estimated model spend; nothing is saved or run.',
    body: object(
      {
        scopeKey,
        mode,
        inheritParent: { type: 'boolean' },
        definition,
        days: { type: 'integer', minimum: 1, maximum: 30 },
      },
      ['scopeKey', 'mode', 'definition']
    ),
  },
  {
    method: 'get',
    path: '/settings/auto-investigation/decisions',
    summary: 'List recent auto-investigation decisions',
    query: {
      incidentId: string,
      scopeKey,
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    },
  },
  {
    method: 'get',
    path: '/settings/auto-investigation/quality',
    summary: 'Read auto-investigation quality and spend',
    query: { days: { type: 'integer', minimum: 1, maximum: 90 }, scopeKey },
  },
  {
    method: 'get',
    path: '/settings/auto-investigation/bindings',
    summary: 'List telemetry bindings',
    query: { serviceId: string },
  },
  {
    method: 'put',
    path: '/settings/auto-investigation/bindings',
    summary: 'Create or update a telemetry binding',
    description:
      'Compare-and-set on expectedRevision (0 = new). Saving a discovered suggestion accepts it.',
    body: object(
      {
        id: string,
        serviceId: string,
        connectionId: string,
        environment: string,
        selector: { type: 'object' },
        recipes: { type: ['array', 'null'], items: { type: 'object' } },
        enabled: { type: 'boolean' },
        expectedRevision: { type: 'integer', minimum: 0 },
      },
      ['serviceId', 'connectionId', 'expectedRevision']
    ),
  },
  {
    method: 'delete',
    path: '/settings/auto-investigation/bindings',
    summary: 'Remove a telemetry binding',
    query: { id: string, expectedRevision: { type: 'integer', minimum: 1 } },
  },
];
