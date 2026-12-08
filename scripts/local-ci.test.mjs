// The local CI runner's exit codes (V4 section 4): a skipped mandatory step passes normally but fails --strict.
// Only the `repo` group runs here, so the test needs no database, Flutter or network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';

const run = (args, env = {}) => spawnSync('bash', ['scripts/local-ci.sh', ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

describe('scripts/local-ci.sh', () => {
  it('refuses an unknown argument with status 2', () => {
    assert.equal(run(['nope']).status, 2);
  });
  it('passes the repo checks', () => {
    const r = run(['repo']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /PASS {2}repo-checks/);
  });
  it('reports a missing tool as SKIP, never as a pass, and exits 0 without --strict', () => {
    const r = run(['repo'], { PYTHON: 'no-such-python-here' });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /SKIP {2}repo-checks: python not found/);
    assert.doesNotMatch(r.stdout, /PASS {2}repo-checks/);
  });
  it('fails --strict with status 3 when a mandatory step is skipped, and lists what it cannot run', () => {
    const r = run(['repo', '--strict'], { PYTHON: 'no-such-python-here' });
    assert.equal(r.status, 3);
    assert.match(r.stdout, /SKIP! repo-checks/);
    assert.match(r.stdout, /BLOCKED android-bundle/);
  });
  it('passes --strict when every mandatory step of the chosen groups ran', () => {
    const r = run(['repo', '--strict']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});
