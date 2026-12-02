import { describe, expect, it } from 'vitest';
import {
  formatGoogleChatPayload,
  formatMicrosoftTeamsPayload,
  formatSlackPayload,
  formatTelegramPayload,
  generateIncidentWebhookPayload,
} from '@/lib/webhooks';

const incident = {
  id: 'inc-1',
  title: 'Database outage',
  description: 'x'.repeat(10_000),
  status: 'OPEN',
  urgency: 'HIGH',
  service: { id: 'svc-1', name: 'API' },
  createdAt: new Date('2026-01-01T00:00:00Z'),
};

describe('webhook payload provider limits', () => {
  it('keeps Telegram text under 4096 characters for a maximum-length description', () => {
    const payload = formatTelegramPayload(incident, 'triggered', 'https://ops.example.com', '123');
    expect(payload.text.length).toBeLessThanOrEqual(4096);
  });

  it('keeps every Slack section under 3000 characters', () => {
    const payload = formatSlackPayload(incident, 'triggered', 'https://ops.example.com');
    for (const block of payload.blocks as Array<{ text?: { text: string } }>) {
      if (block.text) expect(block.text.text.length).toBeLessThanOrEqual(3000);
    }
  });

  it('labels SLA breaches distinctly from new incidents', () => {
    expect(generateIncidentWebhookPayload(incident, 'breached').event.type).toBe('breached');
  });

  it("stamps the Teams card in UTC for Teams to render in each viewer's zone", () => {
    const json = JSON.stringify(
      formatMicrosoftTeamsPayload(incident, 'triggered', 'https://ops.example.com')
    );
    expect(json).toMatch(/Updated: \{\{DATE\(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z, SHORT\)\}\}/);
  });

  it('escapes mentions and markup from incident text in Slack and Google Chat', () => {
    const hostile = { ...incident, title: '<i>x</i>', description: 'ping <!channel> & <b>' };
    const slack = JSON.stringify(
      formatSlackPayload(hostile, 'triggered', 'https://ops.example.com')
    );
    expect(slack).not.toContain('<!channel>');
    expect(slack).toContain('&lt;!channel&gt; &amp; &lt;b&gt;');

    const chat = JSON.stringify(
      formatGoogleChatPayload(hostile, 'triggered', 'https://ops.example.com')
    );
    expect(chat).not.toContain('<i>x</i>');
    expect(chat).toContain('&lt;b&gt;');
  });
});
