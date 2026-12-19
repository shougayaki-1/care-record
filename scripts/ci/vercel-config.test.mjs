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
  const exclusions = config.git.deploymentEnabled;
  assert.ok(exclusions !== null && typeof exclusions === 'object' && !Array.isArray(exclusions), 'Expected a map of Preview exclusions');
  for (const [branch, enabled] of Object.entries(exclusions)) {
    assert.ok(/^(?:dots|codex)\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch), 'Only exact work-branch exclusions are allowed');
    assert.equal(enabled === false, true, 'A work-branch exclusion must be false');
  }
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

test('deployment overrides and broad exclusions are disallowed, while exact work-branch exclusions remain supported', () => {
  assert.throws(() => assertVercelConfig({ ...config, buildCommand: 'example' }), /Unexpected keys at root/);
  for (const branch of ['main', 'staging', 'dots/*']) {
    const changed = structuredClone(config);
    changed.git.deploymentEnabled[branch] = false;
    assert.throws(() => assertVercelConfig(changed), /Only exact work-branch exclusions/);
  }
  const changed = structuredClone(config);
  changed.git.deploymentEnabled['dots/example'] = true;
  assert.throws(() => assertVercelConfig(changed), /must be false/);
  changed.git.deploymentEnabled['dots/example'] = false;
  assertVercelConfig(changed);
});
