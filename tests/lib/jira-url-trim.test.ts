import { describe, expect, it } from 'vitest';
import { normalizeJiraBaseUrl, stripTrailingSlashes } from '@/lib/jira-validation';

describe('stripTrailingSlashes', () => {
  it('removes every trailing slash and handles long slash runs in linear time', () => {
    expect(stripTrailingSlashes('https://acme.atlassian.net///')).toBe(
      'https://acme.atlassian.net'
    );
    expect(stripTrailingSlashes(`${'/'.repeat(100_000)}x`)).toBe(`${'/'.repeat(100_000)}x`);
    expect(stripTrailingSlashes('/'.repeat(100_000))).toBe('');
  });

  it('keeps Jira base URLs normalized without a trailing slash', () => {
    expect(normalizeJiraBaseUrl(' acme.atlassian.net// ')).toBe('https://acme.atlassian.net');
  });
});
