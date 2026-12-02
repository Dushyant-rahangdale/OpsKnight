import { describe, expect, it } from 'vitest';
import { parseDashboardWindow } from '@/lib/reports/dashboard-templates';

describe('parseDashboardWindow', () => {
  it('keeps an offered window', () => {
    expect(parseDashboardWindow('30')).toBe(30);
    expect(parseDashboardWindow('1')).toBe(1);
  });

  it('falls back to 7 days for missing, fractional or unoffered values', () => {
    for (const value of [undefined, '', '2.5', '45', '-7', 'abc', 'Infinity']) {
      expect(parseDashboardWindow(value)).toBe(7);
    }
  });
});
