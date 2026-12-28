import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const run = (args, input = '') => spawnSync(process.execPath, [
  '--conditions=react-server', '--import', 'tsx', 'scripts/audit/review-scheduled.ts', ...args,
], {
  input, encoding: 'utf8', timeout: 15_000,
  // Never inherit real credentials or provider configuration.
  env: { PATH: process.env.PATH ?? '' },
});

test('protected scheduled reviewer help and invalid arguments are local only', () => {
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Disabled by default/);
  assert.equal(help.stderr, '');
  const invalid = run(['--dry-run']);
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stderr.trim(), 'audit_scheduled_review_invalid_arguments');
  assert.equal(invalid.stdout, '');
});

test('unconfigured protected entry does not reveal stdin or imply success', () => {
  const secretCanary = 'synthetic-input-never-in-logs';
  const result = run([], secretCanary);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), 'audit_scheduled_review_not_configured');
  assert.equal(result.stdout, '');
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(secretCanary));
});
