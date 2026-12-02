import { beforeEach, describe, expect, it, vi } from 'vitest';

const createMany = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ default: { mcpCallLog: { createMany } } }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));

import {
  flushMcpCallLog,
  queuedMcpCallLogForTests,
  recordMcpCallLog,
} from '@/lib/mcp/core/call-log';

const row = (requestId: string) => ({
  grantId: 'g',
  tool: 'whoami',
  operationId: null,
  outcome: 'ok',
  durationMs: 1,
  requestId,
  errorCode: null,
});
const written = (call: number) =>
  (createMany.mock.calls.at(call)![0] as { data: { requestId: string }[] }).data.map(
    entry => entry.requestId
  );

describe('MCP activity log writes', () => {
  beforeEach(() => createMany.mockReset());

  it('keeps a failed batch and writes it with the next flush', async () => {
    createMany.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ count: 2 });
    recordMcpCallLog(row('a'));
    await flushMcpCallLog();
    expect(queuedMcpCallLogForTests()).toBe(1);
    recordMcpCallLog(row('b'));
    await flushMcpCallLog();
    expect(written(1)).toEqual(['a', 'b']);
    expect(queuedMcpCallLogForTests()).toBe(0);
  });

  it('drops a batch that fails twice so a long outage cannot grow memory', async () => {
    createMany.mockRejectedValue(new Error('down'));
    recordMcpCallLog(row('a'));
    await flushMcpCallLog();
    recordMcpCallLog(row('b'));
    await flushMcpCallLog();
    // "a" failed twice and is gone; "b" failed once and waits for one more try.
    expect(queuedMcpCallLogForTests()).toBe(1);
    createMany.mockResolvedValue({ count: 1 });
    await flushMcpCallLog();
    expect(written(2)).toEqual(['b']);
  });

  it('runs waiting flushes one after another, so concurrent failures do not lose a batch', async () => {
    let release!: () => void;
    createMany
      .mockImplementationOnce(
        () => new Promise((_, reject) => (release = () => reject(new Error('down'))))
      )
      .mockImplementationOnce(() => {
        // A request finishing while this retry is in flight queues another row.
        recordMcpCallLog(row('third'));
        return Promise.reject(new Error('down'));
      })
      .mockResolvedValue({ count: 2 });
    recordMcpCallLog(row('first'));
    const inFlight = flushMcpCallLog();
    recordMcpCallLog(row('second'));
    const waiterA = flushMcpCallLog();
    const waiterB = flushMcpCallLog();
    release();
    await Promise.all([inFlight, waiterA, waiterB]);
    // Never two writes at once: the batch that failed once ("second") is retried with "third".
    expect(createMany.mock.calls.map((_, call) => written(call))).toEqual([
      ['first'],
      ['first', 'second'],
      ['second', 'third'],
    ]);
  });
});
