import assert from 'node:assert/strict';
import test from 'node:test';
import { localMobilePilotArguments, playwrightArguments } from './playwright-arguments.mjs';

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

test('Mobile pilot is explicitly opt-in and uses complete Mobile baseline or one of two shards', () => {
  assert.equal(localMobilePilotArguments(['all'], { CI: 'true' }), null);
  assert.equal(localMobilePilotArguments(['critical', 'tests/auth.spec.ts'], {}), null);
  const flags = ['test', '--project=mobile-chrome', '--workers=1', '--retries=1', '--reporter=json'];
  assert.deepEqual(localMobilePilotArguments(['--local-mobile-pilot', 'baseline'], {}), flags);
  for (const part of ['1/2', '2/2']) {
    assert.deepEqual(localMobilePilotArguments(['--local-mobile-pilot', part], { APP_ENV: 'test', E2E_PROJECT: 'mobile-chrome' }),
      [...flags, '--shard=' + part]);
  }
});

test('Mobile pilot rejects partial suites, fake/surplus options, and hosted or redirected execution', () => {
  for (const args of [
    ['--local-mobile-pilot'], ['--local-mobile-pilot', '0/2'], ['--local-mobile-pilot', '1/3'],
    ['--local-mobile-pilot', '1/2', 'tests/auth.spec.ts'], ['--local-mobile-pilot', '--list'],
  ]) {
    assert.throws(() => localMobilePilotArguments(args, {}), /baseline, 1\/2, or 2\/2 only/);
  }
  for (const env of [
    { CI: 'true' }, { GITHUB_ACTIONS: 'true' }, { VERCEL: '1' }, { APP_ENV: 'staging' },
    { DOCKER_HOST: 'tcp://fixture.invalid:2376' }, { DOCKER_CONTEXT: 'other' },
    { DOCKER_CONFIG: 'alternate' }, { E2E_PROJECT: 'chromium' },
  ]) {
    assert.throws(() => localMobilePilotArguments(['--local-mobile-pilot', '1/2'], env), /requires a local shell/);
  }
});
