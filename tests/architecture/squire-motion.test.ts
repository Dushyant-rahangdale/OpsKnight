import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(process.cwd(), 'src/components/squire');
const css = ['squire-bar.css', 'squire-mascot.css'].map(name => ({
  name,
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- a fixed list of repository files
  text: readFileSync(join(dir, name), 'utf8'),
}));

/** Every @keyframes block of a stylesheet, with the properties it sets. */
function keyframes(text: string) {
  const blocks: Array<{ name: string; properties: Set<string> }> = [];
  const start = /@keyframes\s+([\w-]+)\s*\{/g;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    let depth = 1;
    let index = start.lastIndex;
    while (depth > 0 && index < text.length) {
      const char = text.charAt(index);
      if (char === '{') depth += 1;
      if (char === '}') depth -= 1;
      index += 1;
    }
    const body = text.slice(start.lastIndex, index - 1);
    const properties = new Set([...body.matchAll(/([a-z-]+)\s*:/g)].map(found => found[1]!));
    blocks.push({ name: match[1]!, properties });
  }
  return blocks;
}

describe('Squire motion stays cheap', () => {
  it('animates only transform and opacity, which the compositor can run without repainting', () => {
    const offenders = css.flatMap(({ name, text }) =>
      keyframes(text)
        .filter(block => [...block.properties].some(p => p !== 'transform' && p !== 'opacity'))
        .map(block => `${name}: ${block.name} animates ${[...block.properties].join(', ')}`)
    );
    expect(offenders).toEqual([]);
  });

  it('puts no filter on the mascot while its parts animate (it re-paints the whole figure every frame)', () => {
    const bar = css[0]!.text;
    const rule = /\.sqbar-actor \.opsknight-squire\s*\{[^}]*\}/.exec(bar)?.[0] ?? '';
    expect(rule).not.toBe('');
    expect(rule).not.toMatch(/filter\s*:/);
    expect(bar).not.toMatch(/\.sqbar-stage\.lit[^{]*\{[^}]*filter\s*:/);
  });

  it('keeps the mascot depth (shadow and lantern glow) as static layers, not filters', () => {
    const bar = css[0]!.text;
    expect(bar).toMatch(/\.sqbar-actor::before\s*\{[^}]*radial-gradient/);
    expect(bar).toMatch(/\.sqbar-stage\.lit \.sqbar-actor::before\s*\{\s*opacity:\s*0/);
    expect(bar).toMatch(/\.sqbar-stage\.lit \.sqbar-actor::after\s*\{\s*opacity:\s*1/);
    expect(bar).not.toMatch(/\.sqbar-actor\s*\{[^}]*transform-style:\s*preserve-3d/);
    expect(bar).not.toMatch(/\.sqbar-glow\s*\{[^}]*mix-blend-mode:\s*screen/);
  });

  it('plays the pop (ring, flash, squash) once rather than looping it', () => {
    const bar = css[0]!.text;
    for (const animation of ['sqbar-pop-ring', 'sqbar-pop-flash', 'sqbar-popper-squash']) {
      const line = bar.split('\n').find(row => row.includes(`animation: ${animation} `));
      expect(line, animation).toBeDefined();
      expect(line).not.toMatch(/infinite/);
    }
  });

  it('keeps the confetti out of the mascot SVG', () => {
    expect(css.map(file => file.text).join('\n')).not.toContain('oksq-confetti');
    expect(readFileSync(join(dir, 'OpsKnightSquire.tsx'), 'utf8')).not.toContain('confetti');
  });

  it('loads the status-bar mascot as its own chunk, not with the launcher', () => {
    const launcher = readFileSync(join(dir, 'SquireLauncher.tsx'), 'utf8');
    expect(launcher).not.toMatch(/^import SquireBarCompanion/m);
    expect(launcher).toContain("import('./SquireBarCompanion')");
  });
});
