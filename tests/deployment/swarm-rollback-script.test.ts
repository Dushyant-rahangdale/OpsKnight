/* eslint-disable security/detect-non-literal-fs-filename -- Paths are a fresh mkdtemp directory joined with fixed names. */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })));

/** Runs rollback.sh against a fake `docker` for an integrated stack with one app service. */
function runRollback(fake: { previousSpec: boolean; rollbackExit: number }) {
  const bin = mkdtempSync(join(tmpdir(), 'swarm-rollback-'));
  dirs.push(bin);
  writeFileSync(
    join(bin, 'docker'),
    `#!/usr/bin/env bash
if [ "$1 $2" = "service inspect" ]; then
  [ "\${@: -1}" = "opsknight_opsknight-app" ] || exit 1
  if [ "$3" = "--format" ]; then ${fake.previousSpec ? 'echo yes' : 'echo'}; fi
  exit 0
fi
if [ "$1 $2" = "service rollback" ]; then exit ${fake.rollbackExit}; fi
exit 0
`
  );
  chmodSync(join(bin, 'docker'), 0o755);
  // The convergence wait is irrelevant here.
  writeFileSync(join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n');
  chmodSync(join(bin, 'sleep'), 0o755);
  return spawnSync('bash', ['deploy/swarm/scripts/rollback.sh'], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    encoding: 'utf8',
  });
}

describe('swarm rollback.sh', () => {
  it('fails when docker rejects a rollback instead of reporting it as a warning', () => {
    const result = runRollback({ previousSpec: true, rollbackExit: 1 });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Rollback failed for: opsknight_opsknight-app');
    expect(result.stdout).not.toContain('Waiting 15s');
  });

  it('skips a service that has no previous version', () => {
    const result = runRollback({ previousSpec: false, rollbackExit: 1 });
    expect(result.stdout).toContain('has no prior version to roll back to');
    expect(result.stdout).not.toContain('Rollback failed');
  });
});
