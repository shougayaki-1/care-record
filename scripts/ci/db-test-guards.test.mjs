import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('destructive concurrency fixtures refuse development and unrelated containers', () => {
  for (const script of ['test-owner-add-concurrency.mjs', 'test-internal-work-concurrency.mjs', 'check-upgrade-fixture.mjs', 'check-attendance-transition.mjs', 'test-audit-v2-concurrency.mjs', 'test-audit-verification-request-concurrency.mjs', 'test-audit-cutover.mjs']) {
    for (const container of [undefined, 'supabase_db_care-record', 'supabase_db_production', 'supabase_db_care-record-owner-add-test-bad;name']) {
      const result = spawnSync(process.execPath, [`scripts/db/${script}`, ...(container ? [container] : [])], {
        encoding: 'utf8',
        // An invalid container must fail at the guard before looking for Docker.
        env: { PATH: '/nonexistent' },
      });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /dedicated disposable/);
      assert.doesNotMatch(result.stderr, /ENOENT/);
    }
  }
});

test('each attendance transition phase refuses a mismatched or linked project before starting Docker', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'attendance-transition-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const project = 'care-record-owner-add-test-311';
  const config = join(cwd, 'supabase/config.toml');
  const links = join(cwd, 'supabase/.temp');
  mkdirSync(links, { recursive: true });
  function rejected(phase, appEnv = 'test') {
    const result = spawnSync(process.execPath, [
      resolve('scripts/db/check-attendance-transition.mjs'), 'supabase_db_' + project, phase,
    ], { cwd, encoding: 'utf8', env: { PATH: '/nonexistent', APP_ENV: appEnv } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Error: (?:Pass a|Require the) dedicated disposable/);
    assert.doesNotMatch(result.stderr, /ENOENT/);
  }
  for (const phase of ['before', 'close', 'after']) {
    writeFileSync(config, 'project_id = "care-record-owner-add-test-other"');
    rejected(phase);
    writeFileSync(config, 'project_id = "' + project + '"');
    rejected(phase, 'production');
    for (const name of ['project-ref', 'linked-project.json', 'pooler-url']) {
      writeFileSync(join(links, name), '');
      rejected(phase);
      rmSync(join(links, name));
    }
  }
  rejected('unexpected');
});
