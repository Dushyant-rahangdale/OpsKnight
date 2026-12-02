import { describe, expect, it } from 'vitest';
import { statusRequestHost } from '@/lib/request-host';

describe('statusRequestHost', () => {
  it('reads the right-most forwarded host, as the status page itself does', () => {
    expect(
      statusRequestHost(
        new Headers({ 'x-forwarded-host': 'evil.example, app.example.com', host: 'internal' })
      )
    ).toBe('app.example.com');
  });

  it('falls back to Host', () => {
    expect(statusRequestHost(new Headers({ host: 'status.example.com' }))).toBe(
      'status.example.com'
    );
    expect(statusRequestHost(new Headers())).toBe('');
  });
});
