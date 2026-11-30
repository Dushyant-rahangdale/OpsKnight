import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checksum, matchesChecksum } from '@/lib/automation/cache';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('automation version checksum', () => {
  const value = { b: 1, B: { z: 1, a: 2 }, a: [{ y: 1, x: 2 }] };

  it('orders keys by code point, independent of the ICU build', () => {
    expect(checksum(value)).toBe(sha('{"B":{"a":2,"z":1},"a":[{"x":2,"y":1}],"b":1}'));
  });

  it('still verifies versions published with the legacy localeCompare ordering', () => {
    const legacy = sha('{"a":[{"x":2,"y":1}],"b":1,"B":{"a":2,"z":1}}');
    expect(matchesChecksum(value, legacy)).toBe(true);
    expect(matchesChecksum(value, checksum(value))).toBe(true);
    expect(matchesChecksum(value, sha('tampered'))).toBe(false);
  });
});
