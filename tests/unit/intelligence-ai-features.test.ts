import { describe, expect, it } from 'vitest';
import {
  aiFeatureGroups,
  countEnabledInvestigationServices,
  type AiFeatureState,
} from '@/lib/intelligence/settings/ai-features';

const base: AiFeatureState = {
  ai: {
    enabled: false,
    hasModel: false,
    squireEnabled: true,
    historyEnabled: true,
    extendedActions: false,
    resultCache: false,
    embeddings: false,
    chatOps: false,
    mcp: false,
    mobile: false,
  },
  intelligence: {
    handoffSummary: false,
    pageContext: false,
    peopleInsights: false,
    warRoomKickoff: false,
    warRoomCapture: false,
  },
  digestEnabled: false,
  knowledgeEnabled: false,
  services: { total: 12, briefing: 0, nudge: 0, postmortemDraft: 0, investigation: 0 },
};
const find = (state: AiFeatureState, id: string) =>
  aiFeatureGroups(state)
    .flatMap(group => group.rows)
    .find(row => row.id === id)!;

describe('aiFeatureGroups', () => {
  it('lists every feature once, in five groups, each with a working link', () => {
    const groups = aiFeatureGroups(base);
    expect(groups.map(group => group.id)).toEqual([
      'assistant',
      'summaries',
      'proactive',
      'where',
      'search',
    ]);
    const rows = groups.flatMap(group => group.rows);
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length);
    for (const row of rows) {
      expect(row.href).toMatch(/^\/settings\/intelligence/);
      expect(row.title && row.what && row.linkLabel).toBeTruthy();
    }
  });

  it('says Squire is on by default but that written answers still need a model', () => {
    expect(find(base, 'squire').status).toBe('on');
    expect(find(base, 'ai-answers')).toMatchObject({ status: 'off', linkLabel: 'Add a model' });
    const noModel = { ...base, ai: { ...base.ai, enabled: true } };
    expect(find(noModel, 'ai-answers')).toMatchObject({ status: 'needs-model' });
    expect(find(noModel, 'incident-summary').status).toBe('needs-model');
  });

  it('turns the summaries on only when AI is on and a model exists', () => {
    const ready = { ...base, ai: { ...base.ai, enabled: true, hasModel: true } };
    expect(find(ready, 'incident-summary').status).toBe('on');
    expect(find(ready, 'postmortem-draft').status).toBe('on');
    expect(find(ready, 'ai-answers')).toMatchObject({ status: 'on', linkLabel: 'Change' });
  });

  it('flags a switched-on feature that has no model behind it, and leaves model-free ones alone', () => {
    const state = {
      ...base,
      intelligence: { ...base.intelligence, handoffSummary: true },
      digestEnabled: true,
      services: { ...base.services, briefing: 3, nudge: 2 },
    };
    expect(find(state, 'handoff').status).toBe('needs-model');
    expect(find(state, 'briefing')).toMatchObject({
      status: 'needs-model',
      detail: '3 of 12 services',
    });
    // A reminder and the digest need no model.
    expect(find(state, 'nudge').status).toBe('on');
    expect(find(state, 'digest').status).toBe('on');
  });

  it('describes per-service features without dividing by zero', () => {
    const empty = {
      ...base,
      services: { total: 0, briefing: 0, nudge: 0, postmortemDraft: 0, investigation: 0 },
    };
    expect(find(empty, 'briefing').detail).toBe('No services yet');
  });

  it('links Automatic investigation to the auto-investigation settings section', () => {
    expect(find(base, 'investigation').href).toBe('/settings/intelligence/ai#auto-investigation');
  });
});

describe('countEnabledInvestigationServices', () => {
  const services = [
    { id: 'svc-1', teamId: 'team-1' },
    { id: 'svc-2', teamId: 'team-1' },
    { id: 'svc-3', teamId: null },
  ];

  it('counts workspace-wide rules while honoring service OFF overrides and selected-service filters', () => {
    const workspaceOn = {
      scopeKey: 'WORKSPACE',
      mode: 'ON',
      inheritParent: true,
      definition: {
        rules: [
          { id: 'quick-main', label: 'Main', enabled: true, match: {}, action: { depth: 'INVESTIGATE' } },
        ],
      },
    };
    const serviceOff = {
      scopeKey: 'SERVICE:svc-2',
      mode: 'OFF',
      inheritParent: true,
      definition: { rules: [] },
    };
    expect(countEnabledInvestigationServices(services, [workspaceOn, serviceOff])).toBe(2);

    const selectedOnly = {
      scopeKey: 'WORKSPACE',
      mode: 'ON',
      inheritParent: true,
      definition: {
        rules: [
          {
            id: 'quick-main',
            label: 'Main',
            enabled: true,
            match: { services: { in: ['svc-1'] } },
            action: { depth: 'SUMMARY' },
          },
        ],
      },
    };
    expect(countEnabledInvestigationServices(services, [selectedOnly])).toBe(1);
    expect(countEnabledInvestigationServices(services, [selectedOnly], new Set(['svc-3']))).toBe(2);
  });
});
