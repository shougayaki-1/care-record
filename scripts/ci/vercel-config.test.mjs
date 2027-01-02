import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Intentional changes to an existing schedule or deployment setting should
// update this explicitly reviewed contract in the same PR.
const schedules = new Map([
  ['/api/cron/purge', '0 17 * * *'],
  ['/api/cron/archive-audit', '15 0 * * *'],
  ['/api/cron/backup-daily', '0 1 * * *'],
  ['/api/cron/backup-monthly', '0 2 1 * *'],
]);
const schema = 'https://openapi.vercel.sh/vercel.json';

function assertExactKeys(value, keys, location) {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value), `${location} must be an object`);
  const expected = new Set(keys);
  const actual = Object.keys(value);
  assert.ok(actual.length === expected.size && actual.every(key => expected.has(key)), `Unexpected keys at ${location}`);
}

function assertVercelConfig(config) {
  assertExactKeys(config, ['$schema', 'crons', 'git'], 'root');
  assert.ok(config.$schema === schema, 'Unexpected Vercel schema');
  assert.ok(Array.isArray(config.crons) && config.crons.length === schedules.size, 'Unexpected cron count');
  const seen = new Set();
  for (const cron of config.crons) {
    assertExactKeys(cron, ['path', 'schedule'], 'cron declaration');
    assert.ok(schedules.has(cron.path), 'Unexpected cron path');
    assert.ok(!seen.has(cron.path), 'Duplicate cron path');
    assert.ok(cron.schedule === schedules.get(cron.path), 'Unexpected cron schedule');
    seen.add(cron.path);
  }
  assertExactKeys(config.git, ['deploymentEnabled'], 'git');
  const policy = config.git.deploymentEnabled;
  assertExactKeys(policy, ['**', 'main'], 'git.deploymentEnabled');
  assert.equal(policy['**'], false, 'Development branches must not auto-deploy');
  assert.equal(policy.main, true, 'The existing main production deployment must remain enabled');
}

const config = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));

test('tracked Vercel config preserves existing cron targets, schedules, and deployment defaults', () => {
  assertVercelConfig(config);
  for (const path of schedules.keys()) {
    const source = readFileSync(new URL(`../../src/app${path}/route.ts`, import.meta.url), 'utf8');
    assert.match(source, /^export\s+(?:async\s+)?function\s+GET\s*\(/m, `Expected a GET handler at ${path}`);
  }
});

test('cron changes require an explicit review of their contract, including added, repeated or redirected paths', () => {
  const alteredSchedule = structuredClone(config);
  alteredSchedule.crons[0].schedule = '0 16 * * *';
  assert.throws(() => assertVercelConfig(alteredSchedule), /Unexpected cron schedule/);
  const extra = structuredClone(config);
  extra.crons.push({ path: '/api/cron/example', schedule: '0 0 * * *' });
  assert.throws(() => assertVercelConfig(extra), /Unexpected cron count/);
  const duplicate = structuredClone(config);
  duplicate.crons[0] = duplicate.crons[1];
  assert.throws(() => assertVercelConfig(duplicate), /Duplicate cron path/);
  const redirected = structuredClone(config);
  redirected.crons[0].path = '/api/cron/example';
  assert.throws(() => assertVercelConfig(redirected), /Unexpected cron path/);
});

test('only main can trigger Git deployments; no per-branch exceptions or unrelated overrides', () => {
  assert.throws(() => assertVercelConfig({ ...config, buildCommand: 'example' }), /Unexpected keys at root/);
  for (const branch of ['staging', 'dots/*', 'feature/example', 'integration/mcp']) {
    const changed = structuredClone(config);
    changed.git.deploymentEnabled[branch] = true;
    assert.throws(() => assertVercelConfig(changed), /Unexpected keys at git.deploymentEnabled/);
  }
  for (const [branch, value] of [['**', true], ['main', false]]) {
    const changed = structuredClone(config);
    changed.git.deploymentEnabled[branch] = value;
    assert.throws(() => assertVercelConfig(changed), /must (not auto-deploy|remain enabled)/);
  }
});
