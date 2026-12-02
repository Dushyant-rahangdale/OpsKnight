import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function startWith(keys: string | undefined) {
  vi.stubEnv('OPSKNIGHT_EXECUTION_PUBLIC_KEYS', keys ?? '');
  vi.stubEnv('OPSKNIGHT_EXECUTION_PUBLIC_KEY', '');
  vi.resetModules();
  const { run } = await import('../../../agent/src/index');
  return run({ baseUrl: 'https://opsknight.example.com' });
}

describe('Agent startup execution signing pin', () => {
  it('reports a malformed OPSKNIGHT_EXECUTION_PUBLIC_KEYS instead of asking for a pin', async () => {
    await expect(startWith('{"default": ')).rejects.toThrow(/set but invalid/);
  });

  it('still asks for a pin when none is configured', async () => {
    await expect(startWith(undefined)).rejects.toThrow(/^Pin OPSKNIGHT_EXECUTION_PUBLIC_KEY/);
  });
});
