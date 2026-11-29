import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  detectCapabilities,
  resetCapabilityCacheForTests,
} from '@/lib/intelligence/similarity/capabilities';
import { testPrisma as db } from '../../helpers/test-db';

/** Installing pg_trgm after the migrations ran must still switch similarity to the trigram tier. */
const runScript = () =>
  execFileSync('node', ['scripts/create-squire-search-indexes.cjs'], {
    env: { ...process.env },
    encoding: 'utf8',
  });

beforeAll(() => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'))
    throw new Error('Dedicated test DB required');
});
afterAll(() => {
  resetCapabilityCacheForTests();
});

describe('search index script', () => {
  it('installs pg_trgm and the similarity indexes, so the tier becomes trigram, and is safe to rerun', async () => {
    await db.$executeRawUnsafe('DROP EXTENSION IF EXISTS pg_trgm CASCADE');
    resetCapabilityCacheForTests();
    expect((await detectCapabilities(db)).similarityTier).toBe('FTS_ONLY');

    expect(runScript()).toContain('Installed the pg_trgm extension');
    resetCapabilityCacheForTests();
    expect(await detectCapabilities(db)).toMatchObject({
      trigramAvailable: true,
      similarityTier: 'TRIGRAM_FTS',
    });

    // Second run: nothing to install, and the indexes already exist.
    const again = runScript();
    expect(again).not.toContain('Installed the pg_trgm extension');
    expect(again).toContain('Trigram search indexes are ready');
  }, 120_000);
});
