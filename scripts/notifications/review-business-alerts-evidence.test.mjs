import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const command = fileURLToPath(new URL('./review-business-alerts-evidence.mjs', import.meta.url));
const sha = 'a'.repeat(40);
const asOf = '2026-12-20';

function fixture() {
  const common = { commit: sha, checkedOn: asOf, validThrough: '2026-12-31' };
  return { schemaVersion: 1, targetCommit: sha,
    staging: { ...common, environment: 'staging', source: 'synthetic_actions', reference: '100000001',
      checks: { schedule: true, recipient_scope: true, daily_weekly_dedup: true, disable_and_resume: true } },
    production: { ...common, environment: 'production', source: 'read_only_configuration_review', reference: 'OPS-1',
      checks: { fixed_project_environment: true, least_privilege_worker: true, pinned_host_and_role: true,
        verify_full_with_environment_ca: true, schedule_and_monitoring: true, stop_owner_assigned: true } } };
}

function run(value, day = asOf) {
  const result = spawnSync(process.execPath, [command, day], {
    input: typeof value === 'string' ? value : JSON.stringify(value), encoding: 'utf8', timeout: 5000
  });
  assert.ifError(result.error);
  assert.equal(result.stderr, '');
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.activationAuthorized, false);
  assert.equal(result.status, parsed.decision === 'reviewable' ? 0 : 1);
  return parsed;
}

test('complete and fresh evidence is reviewable, not activation approval', () => {
  assert.deepEqual(run(fixture()), { decision: 'reviewable', activationAuthorized: false, reasons: [] });
});

test('staging evidence never substitutes for production review', () => {
  const value = fixture();
  value.production = null;
  assert.deepEqual(run(value).reasons, ['production_missing']);
  value.production = value.staging;
  assert.deepEqual(run(value).reasons, ['production_invalid']);
});

test('wrong evidence scope, commit and reference block independently', () => {
  const value = fixture();
  Object.assign(value.staging, { environment: 'production', commit: 'b'.repeat(40), reference: 'OPS-1' });
  assert.deepEqual(run(value).reasons, ['staging_wrong_scope', 'staging_wrong_commit', 'staging_invalid_reference']);
});

test('expired and impossible evidence dates are rejected', () => {
  const value = fixture();
  value.production.checkedOn = '2026-12-13';
  value.production.validThrough = '2026-12-19';
  assert.deepEqual(run(value).reasons, ['production_expired']);
  value.production.validThrough = '2026-02-30';
  assert.deepEqual(run(value).reasons, ['production_invalid_dates']);
  assert.deepEqual(run(value, '2026-02-30').reasons, ['invalid_as_of']);
});

test('missing dedup or stop-owner confirmation keeps the candidate on hold', () => {
  const value = fixture();
  value.staging.checks.daily_weekly_dedup = false;
  value.production.checks.stop_owner_assigned = false;
  assert.deepEqual(run(value).reasons, ['staging_daily_weekly_dedup_not_confirmed', 'production_stop_owner_assigned_not_confirmed']);
});

test('rejects extraneous fields, malformed and oversized documents without echoing input', () => {
  const value = fixture();
  value.production.unexpected = 'not-allowed-sentinel';
  assert.doesNotMatch(JSON.stringify(run(value)), /not-allowed-sentinel/);
  for (const text of ['{', 'x'.repeat(17 * 1024)]) assert.deepEqual(run(text).reasons, ['invalid_document']);
});
