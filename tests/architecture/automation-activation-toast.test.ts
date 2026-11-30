import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('automation workspace candidate activation', () => {
  const source = readFileSync('src/components/automation/AutomationWorkspace.tsx', 'utf8');

  it('sends the reviewed readiness policy revision and confirms the activation, not a mode change', () => {
    expect(source).toContain(
      'expectedReadinessPolicyRevision: reviewData?.candidateReadiness?.settingsRevision'
    );
    expect(source).not.toContain("review === 'LIVE' || review === 'activateCandidate'");
    expect(source).toContain('Candidate version activated.');
  });
});
