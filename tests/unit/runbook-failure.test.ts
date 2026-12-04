import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  opsHelpersOn: vi.fn(),
  phraseOnDemand: vi.fn(),
  findFirst: vi.fn(),
  stepFindMany: vi.fn(),
  stepFindFirst: vi.fn(),
  readWhere: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  default: {
    runbookExecution: { findFirst: mock.findFirst },
    runbookExecutionStep: { findMany: mock.stepFindMany, findFirst: mock.stepFindFirst },
  },
}));
vi.mock('@/lib/authorization-filters', () => ({
  runbookExecutionReadWhere: mock.readWhere,
}));
vi.mock('@/lib/intelligence/helpers/on-demand', () => ({
  opsHelpersOn: mock.opsHelpersOn,
  phraseOnDemand: mock.phraseOnDemand,
}));

import { explainRunbookFailure, RUNBOOK_FAILURE_PROMPT } from '@/lib/intelligence/helpers/runbook-failure';

describe('explainRunbookFailure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.opsHelpersOn.mockResolvedValue(true);
    mock.readWhere.mockReturnValue({});
    mock.phraseOnDemand.mockResolvedValue('Step timed out awaiting manual approval.');
    mock.stepFindMany.mockResolvedValue([]);
    mock.stepFindFirst.mockResolvedValue(null);
  });

  it('includes step name, step type, and approval-gate context for timed-out manual gates with empty output', async () => {
    mock.findFirst.mockResolvedValue({
      status: 'TIMED_OUT',
      failureCode: 'EXECUTION_TIMEOUT',
      failureMessage: null,
      steps: [],
    });
    mock.stepFindMany.mockResolvedValue([
      {
        name: 'Manual',
        stepKey: 'first_step',
        type: 'MANUAL',
        status: 'CANCELLED',
        requiresApproval: true,
        approvedAt: null,
        errorCode: null,
        errorMessage: null,
        outputPreview: null,
      },
    ]);

    const result = await explainRunbookFailure(
      { id: 'u1', role: 'ADMIN', status: 'ACTIVE' } as never,
      'exec-1'
    );
    expect(result).not.toBeNull();
    expect(mock.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          steps: expect.objectContaining({
            where: { status: { in: ['FAILED', 'UNKNOWN'] } },
            take: 1,
          }),
        }),
      })
    );
    expect(result!.detail).toContain('Manual');
    expect(result!.detail).toContain('MANUAL, approval gate');
    expect(result!.detail).toContain('not approved');
    expect(result!.detail).toContain('EXECUTION_TIMEOUT');

    expect(mock.phraseOnDemand).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        prompt: RUNBOOK_FAILURE_PROMPT,
        facts: expect.stringContaining('Step: Manual (MANUAL, approval gate, status CANCELLED)'),
      })
    );
    const facts = mock.phraseOnDemand.mock.calls[0][1].facts as string;
    expect(facts).toContain('Approval: required (not approved)');
    expect(facts).toContain('Status: TIMED_OUT, code EXECUTION_TIMEOUT');
    expect(facts).not.toContain('Step: unknown');
  });

  it('keeps FAILED/UNKNOWN steps separate so later cancelled steps never crowd them out', async () => {
    mock.findFirst.mockResolvedValue({
      status: 'TIMED_OUT',
      failureCode: 'EXECUTION_TIMEOUT',
      failureMessage: null,
      steps: [
        {
          name: 'Drain node',
          stepKey: 'drain',
          type: 'HTTP',
          status: 'UNKNOWN',
          requiresApproval: false,
          approvedAt: null,
          errorCode: 'WRITE_UNCERTAIN',
          errorMessage: 'Connection closed mid-response',
          outputPreview: '{"partial":true}',
        },
      ],
    });

    const result = await explainRunbookFailure(
      { id: 'u1', role: 'ADMIN', status: 'ACTIVE' } as never,
      'exec-2'
    );
    expect(result).not.toBeNull();
    expect(result!.detail).toContain('Drain node');
    expect(result!.detail).toContain('WRITE_UNCERTAIN');
    expect(mock.stepFindMany).not.toHaveBeenCalled();
  });
});
