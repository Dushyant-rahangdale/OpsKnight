import { describe, expect, it, vi } from 'vitest';

const cachedGenerate = vi.fn(async (..._args: unknown[]) => ({ text: 'Done.' }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/intelligence/ai/settings', () => ({
  getAiSettings: async () => ({ enabled: true }),
}));
vi.mock('@/lib/intelligence/settings/service', () => ({
  getIntelligenceSettings: async () => ({}),
}));
vi.mock('@/lib/intelligence/ai/gateway', () => ({ registerAiGateway: () => undefined }));
vi.mock('@/lib/intelligence/ai/port', () => ({ resolveLanguageModel: async () => ({}) }));
vi.mock('@/lib/intelligence/ai/result-cache', () => ({
  cachedGenerate: (...args: unknown[]) => cachedGenerate(...args),
}));

const { phraseOnDemand } = await import('@/lib/intelligence/helpers/on-demand');

describe('phraseOnDemand', () => {
  it('strips secrets and contact details from the facts before they leave', async () => {
    await phraseOnDemand({ id: 'u1' } as never, {
      feature: 'status-pages.announcement-draft',
      capability: 'SUMMARIZE',
      prompt: { id: 'x', version: 1 },
      instruction: 'Write it.',
      facts: 'Notes: rotate api_key=sk_live_ABCDEF123456 and mail ops@example.com',
      dataClass: 'PERSONAL',
    });
    const request = cachedGenerate.mock.calls[0][1] as {
      messages: Array<{ role: string; content: string; dataClass: string }>;
    };
    const user = request.messages.find(message => message.role === 'user')!;
    expect(user.content).not.toContain('sk_live_ABCDEF123456');
    expect(user.content).not.toContain('ops@example.com');
    expect(user.dataClass).toBe('PERSONAL');
  });
});
