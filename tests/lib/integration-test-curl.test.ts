import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { quickTestCurlBody } from '@/lib/integrations/test-curl';

describe('quickTestCurlBody', () => {
  it.each([`Bob's API`, 'Say "hi"', 'back\\slash'])(
    'stays one valid shell word and valid JSON for %s',
    name => {
      const word = quickTestCurlBody('svc-12345678', name);
      const parsed = execFileSync('sh', ['-c', `printf '%s' ${word}`], { encoding: 'utf8' });
      expect(JSON.parse(parsed).payload.summary).toBe(`${name} Alert Test`);
    }
  );
});
