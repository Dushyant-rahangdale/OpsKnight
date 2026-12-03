import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolve, generate, settings } = vi.hoisted(() => ({
  resolve: vi.fn(),
  generate: vi.fn(),
  settings: vi.fn(),
}));
vi.mock('@/lib/intelligence/ai/port', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/intelligence/ai/port')>()),
  resolveLanguageModel: (...args: unknown[]) => resolve(...args),
}));
vi.mock('@/lib/intelligence/ai/gateway', () => ({ registerAiGateway: () => undefined }));
vi.mock('@/lib/intelligence/ai/result-cache', () => ({
  cachedGenerate: (...args: unknown[]) => generate(...args),
}));
vi.mock('@/lib/intelligence/ai/settings', () => ({ getAiSettings: () => settings() }));

import { phraseOnDemand } from '@/lib/intelligence/helpers/on-demand';

const actor = { id: 'u1' } as Parameters<typeof phraseOnDemand>[0];
const input = {
  feature: 'service.health-brief' as const,
  capability: 'SUMMARIZE' as const,
  prompt: { id: 'p', version: 1 },
  instruction: 'Rephrase.',
  facts: 'Three incidents.',
};

beforeEach(() => {
  resolve.mockReset();
  generate.mockReset();
  settings.mockReset().mockResolvedValue({ enabled: true });
});

describe('phraseOnDemand', () => {
  it('asks for a provider cleared for the facts’ data class and labels the facts with it', async () => {
    resolve.mockResolvedValue({});
    generate.mockResolvedValue({ text: ' Short summary. ' });
    expect(await phraseOnDemand(actor, { ...input, dataClass: 'PERSONAL' })).toBe('Short summary.');
    expect(resolve).toHaveBeenCalledWith('SUMMARIZE', 'PERSONAL');
    const request = generate.mock.calls[0][1];
    expect(request.context.dataClass).toBe('PERSONAL');
    expect(request.messages[1]).toMatchObject({ role: 'user', dataClass: 'PERSONAL' });
  });

  it('drops markdown emphasis and headings, which the panels would show as symbols', async () => {
    resolve.mockResolvedValue({});
    generate.mockResolvedValue({
      text: '## Summary\nUnder strain. **Next step:** review __targets__.',
    });
    expect(await phraseOnDemand(actor, input)).toBe(
      'Summary\nUnder strain. Next step: review targets.'
    );
  });

  it('defaults to internal data', async () => {
    resolve.mockResolvedValue(null);
    expect(await phraseOnDemand(actor, input)).toBeNull();
    expect(resolve).toHaveBeenCalledWith('SUMMARIZE', 'INTERNAL');
  });

  it('falls back to null when AI is off, no provider is cleared, or the call fails', async () => {
    settings.mockResolvedValueOnce({ enabled: false });
    expect(await phraseOnDemand(actor, input)).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
    resolve.mockResolvedValue({});
    generate.mockRejectedValueOnce(new Error('provider down'));
    expect(await phraseOnDemand(actor, input)).toBeNull();
    generate.mockResolvedValueOnce({ text: '   ' });
    expect(await phraseOnDemand(actor, input)).toBeNull();
  });
});
