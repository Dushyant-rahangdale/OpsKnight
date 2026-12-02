import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('automation runtime diagnostics', () => {
  const source = readFileSync('src/lib/automation/runtime.ts', 'utf8');

  it('does not invent decision/trace persistence timings by halving a combined write', () => {
    expect(source).not.toMatch(/elapsed \/ 2/);
  });

  it('logs the underlying exception for both live and candidate fallbacks', () => {
    expect(source).toContain("logFallbackCause('live', runtime.fallbackReason, error)");
    expect(source).toContain(
      "logFallbackCause('candidate', runtime.candidateFallbackReason, candErr)"
    );
  });
});
