import assert from 'node:assert/strict';
import test from 'node:test';
import { githubMobilePilotArguments, localMobilePilotArguments, playwrightArguments } from './playwright-arguments.mjs';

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
    assert.throws(() => localMobilePilotArguments(args, {}), /baseline, 1\/2, or 2\/2/);
  }
  for (const env of [
    { CI: 'true' }, { GITHUB_ACTIONS: 'true' }, { VERCEL: '1' }, { APP_ENV: 'staging' },
    { DOCKER_HOST: 'tcp://fixture.invalid:2376' }, { DOCKER_CONTEXT: 'other' },
    { DOCKER_CONFIG: 'alternate' }, { E2E_PROJECT: 'chromium' },
  ]) {
    assert.throws(() => localMobilePilotArguments(['--local-mobile-pilot', '1/2'], env), /requires a local shell/);
  }
});


test('hosted pilot allows only the exact public Draft update from its original head', () => {
  const repository = { full_name: 'shougayaki-1/care-record', private: false };
  const headRef = 'dots/issue-395-mobile-ab-20261221';
  const env = {
    GITHUB_ACTIONS: 'true', CI: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_REPOSITORY: repository.full_name,
    GITHUB_HEAD_REF: headRef, GITHUB_BASE_REF: 'main', GITHUB_RUN_ATTEMPT: '1',
  };
  const before = '06f73c6e4ac5205d62145fe8a3eb373194bdc42e';
  const after = 'a'.repeat(40);
  const event = {
    action: 'synchronize', number: 399, before, after, repository, pull_request: {
      draft: true, head: { ref: headRef, repo: repository, sha: after }, base: { ref: 'main', repo: repository },
    },
  };
  const args = ['--github-mobile-pilot', '1/2'];
  const golden = ['test', '--project=mobile-chrome', '--workers=1', '--retries=1', '--reporter=json', '--shard=1/2'];
  assert.deepEqual(githubMobilePilotArguments(args, env, () => event), golden);
  const unknownEnv = { ...env, GITHUB_RUN_ATTEMPT: '2' };
  assert.throws(() => githubMobilePilotArguments(args, unknownEnv, () => assert.fail('no event read')), /exact approved/);
  for (const override of [
    { action: 'opened' }, { action: 'reopened' }, { before: after }, { number: 400 },
    { before: undefined }, { after: 'b'.repeat(40) },
  ]) {
    assert.throws(() => githubMobilePilotArguments(args, env, () => ({ ...event, ...override })), /exact approved/);
  }
  const privateRepo = { ...repository, private: true };
  assert.throws(() => githubMobilePilotArguments(args, env, () => ({ ...event, repository: privateRepo })), /exact approved/);
  const fork = { ...event.pull_request, head: { ref: headRef, sha: after, repo: { ...repository, full_name: 'fixture/fork' } } };
  assert.throws(() => githubMobilePilotArguments(args, env, () => ({ ...event, pull_request: fork })), /exact approved/);
  assert.equal(githubMobilePilotArguments(['all'], env, () => assert.fail('no event read')), null);
  assert.throws(() => githubMobilePilotArguments(['--github-mobile-pilot', '3/3'], env, () => event), /baseline, 1\/2, or 2\/2/);
});
