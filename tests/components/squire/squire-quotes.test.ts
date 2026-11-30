import { describe, expect, it } from 'vitest';
import {
  DAILY_QUOTES,
  formatQuoteLine,
  localDayKey,
  pickDailyQuote,
} from '@/components/squire/squire-quotes';

describe('Squire daily uplifting quotes', () => {
  it('contains over 100 unique, concise quotes suitable for status bar and chat', () => {
    expect(DAILY_QUOTES.length).toBeGreaterThanOrEqual(100);
    const seen = new Set<string>();
    for (const quote of DAILY_QUOTES) {
      const normalized = quote.text.trim().toLowerCase();
      expect(normalized.length).toBeGreaterThan(10);
      expect(normalized.length).toBeLessThanOrEqual(160);
      expect(seen.has(normalized)).toBe(false);
      seen.add(normalized);
      expect(formatQuoteLine(quote)).toContain(quote.text);
    }
  });

  it('cycles through the entire library without repeating on consecutive days for one account', () => {
    const start = Date.UTC(2026, 0, 1);
    const texts = new Set<string>();
    for (let day = 0; day < DAILY_QUOTES.length; day += 1) {
      const key = localDayKey(start + day * 86_400_000, 'UTC');
      texts.add(pickDailyQuote('user_ops_1', key).text);
    }
    expect(texts.size).toBe(DAILY_QUOTES.length);
  });

  it('keeps one stable quote per account per day while letting different accounts differ', () => {
    const dayKey = localDayKey(Date.UTC(2026, 10, 30, 8, 30), 'Asia/Kolkata');
    expect(dayKey).toBe('2026-11-30');
    const a1 = pickDailyQuote('acct_alpha', dayKey);
    const a2 = pickDailyQuote('acct_alpha', dayKey);
    expect(a1).toEqual(a2);

    const b1 = pickDailyQuote('acct_beta', dayKey);
    const c1 = pickDailyQuote('acct_gamma', dayKey);
    expect(new Set([a1.text, b1.text, c1.text]).size).toBeGreaterThanOrEqual(2);
  });

  it('falls back cleanly if an invalid timezone is passed', () => {
    expect(localDayKey(Date.UTC(2026, 5, 15, 12, 0), 'Invalid/Zone')).toMatch(
      /^\d{4}-\d{2}-\d{2}$/
    );
  });
});
