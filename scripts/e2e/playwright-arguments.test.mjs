import assert from 'node:assert/strict';
import test from 'node:test';
import { ciMobileShard, playwrightArguments } from './playwright-arguments.mjs';

test('critical stays Chromium-only including file selections', () => {
  assert.deepEqual(playwrightArguments('critical'), ['test', '--project=chromium',
    'tests/auth.spec.ts', 'tests/workspace-routing.spec.ts',
    'tests/staff-features.spec.ts', 'tests/tenant-isolation.spec.ts']);
  assert.deepEqual(playwrightArguments('critical', ['tests/auth.spec.ts']),
    ['test', '--project=chromium', 'tests/auth.spec.ts']);
  assert.throws(() => playwrightArguments('critical', [], 'mobile-chrome'));
});
test('full retains both projects locally and supports isolated CI projects', () => {
  assert.deepEqual(playwrightArguments('all'), ['test']);
  for (const project of ['chromium', 'mobile-chrome']) {
    assert.deepEqual(playwrightArguments('all', [], project), ['test', `--project=${project}`]);
  }
});
test('invalid arguments fail before starting Supabase', () => {
  assert.throws(() => playwrightArguments('unknown'));
  assert.throws(() => playwrightArguments('all', [], 'unknown'));
  assert.throws(() => playwrightArguments('all', [], ''));
  assert.throws(() => playwrightArguments('all', ['--project=unknown']));
});


test('regular runs are untouched and dedicated CI Mobile selectors are restricted to both fixed shards', () => {
  const ci = { GITHUB_ACTIONS: 'true', CI: 'true', APP_ENV: 'test' };
  assert.equal(ciMobileShard(['all'], ci), null);
  assert.equal(ciMobileShard(['critical', 'tests/auth.spec.ts'], ci), null);
  assert.equal(ciMobileShard(['--ci-mobile-shard', '1'], ci), 1);
  assert.equal(ciMobileShard(['--ci-mobile-shard', '2'], ci), 2);
  for (const args of [['--ci-mobile-shard'], ['--ci-mobile-shard', '3'], ['--ci-mobile-shard', '1', 'tests/auth.spec.ts']]) {
    assert.throws(() => ciMobileShard(args, ci), /isolated GitHub Actions job/);
  }
  for (const changed of [{ GITHUB_ACTIONS: 'false' }, { CI: '' }, { APP_ENV: 'production' },
    { E2E_PROJECT: 'chromium' }, { DOCKER_HOST: 'remote' }, { DOCKER_CONTEXT: 'remote' }, { DOCKER_CONFIG: 'remote' }]) {
    assert.throws(() => ciMobileShard(['--ci-mobile-shard', '1'], { ...ci, ...changed }), /isolated GitHub Actions job/);
  }
});
