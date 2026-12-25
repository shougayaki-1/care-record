import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const workflow = readFileSync(new URL('../../.github/workflows/business-alerts.yml', import.meta.url), 'utf8');

test('schedules business alerts daily at 09:10 JST', () => {
  const schedule = workflow.match(/^  schedule:\r?\n((?:^ {4}[^\r\n]+\r?\n)+)/m)?.[1];
  assert.equal(schedule?.trim(), "- cron: '10 0 * * *'");
});

test('keeps scheduled alerts on the production environment and manual dispatch default on staging', () => {
  assert.match(workflow, /^      environment:\r?\n        description: [^\r\n]+\r?\n        type: choice\r?\n        required: true\r?\n        default: staging\r?\n        options: \[staging, production\]\r?$/m);
  assert.match(workflow, /^    if: github\.ref == 'refs\/heads\/main'\r?$/m);
  assert.ok(workflow.split(/\r?\n/).includes("    environment: ${{ inputs.environment || 'production' }}"));
});

test('requires explicit opt-in on the step that invokes business alert delivery', () => {
  const dispatchStep = workflow.match(/^      - name: Dispatch authorized in-app alerts\r?\n((?:^ {8}[^\r\n]+\r?\n)+)/m)?.[1];
  assert.ok(dispatchStep, 'Expected the business alert delivery step');
  assert.match(dispatchStep, /^        if: vars\.BUSINESS_ALERTS_ENABLED == 'true'\r?$/m);
  assert.match(dispatchStep, /^ {10}scripts\/notifications\/run-business-alerts\.sh\r?$/m);
  assert.equal(workflow.match(/scripts\/notifications\/run-business-alerts\.sh\b/g)?.length, 1);
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'business-alerts-test-'));
  const marker = join(dir, 'called');
  const fake = join(dir, 'psql');
  writeFileSync(fake, '#!/bin/sh\nprintf called > "$ALERT_TEST_MARKER"\nprintf "2\\n"\n');
  chmodSync(fake, 0o755);
  return { fake, marker, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ALERT_TEST_MARKER: marker,
    BUSINESS_ALERT_DATABASE_URL: 'postgresql://alert_user:synthetic-password@example.invalid/postgres?sslmode=verify-full',
    BUSINESS_ALERT_EXPECTED_HOST: 'example.invalid', BUSINESS_ALERT_EXPECTED_USER: 'alert_user' } };
}
test('dispatches via pinned host and role without printing credentials', () => {
  const { marker, env } = fixture();
  const result = spawnSync('bash', ['scripts/notifications/run-business-alerts.sh'], { env, encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(readFileSync(marker, 'utf8'), 'called');
  assert.match(result.stdout, /2 notifications/);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-password/);
});
test('rejects host, username and TLS mismatches before connecting', () => {
  for (const [key, value] of [['BUSINESS_ALERT_EXPECTED_HOST', 'other.invalid'], ['BUSINESS_ALERT_EXPECTED_USER', 'other'], ['BUSINESS_ALERT_DATABASE_URL', 'postgresql://alert_user:synthetic-password@example.invalid/postgres?sslmode=require'], ['BUSINESS_ALERT_DATABASE_URL', 'postgresql://alert_user:synthetic-password@example.invalid/postgres?sslmode=verify-full&sslrootcert=system']]) {
    const { marker, env } = fixture(); env[key] = value;
    const result = spawnSync('bash', ['scripts/notifications/run-business-alerts.sh'], { env, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.equal(existsSync(marker), false);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-password/);
  }
});

test('keeps zero dispatches successful and rejects an unknown dispatch count quietly', () => {
  for (const [value, expectedStatus, expectedOutput] of [
    ['0', 0, 'Business alert dispatch completed: 0 notifications.\n'],
    ['unexpected-synthetic-result', 1, 'Unexpected business alert result.\n'],
  ]) {
    const { fake, env } = fixture();
    writeFileSync(fake, '#!/bin/sh\nprintf "%s\\n" "$ALERT_TEST_RESULT"\n');
    const result = spawnSync('bash', ['scripts/notifications/run-business-alerts.sh'], {
      env: { ...env, ALERT_TEST_RESULT: value }, encoding: 'utf8',
    });
    assert.equal(result.status, expectedStatus);
    assert.equal(result.stdout + result.stderr, expectedOutput);
  }
});

test('a failed dispatch is reported once without exposing raw diagnostics or claiming success', () => {
  const { fake, marker, env } = fixture();
  writeFileSync(fake, '#!/bin/sh\nprintf called >> "$ALERT_TEST_MARKER"\nprintf "0\\n"\nprintf "synthetic private diagnostic\\n" >&2\nexit 2\n');
  const result = spawnSync('bash', ['scripts/notifications/run-business-alerts.sh'], { env, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(readFileSync(marker, 'utf8'), 'called');
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Business alert dispatch failed.\n');
});

test('a malformed configured address fails with a fixed message before dispatch', () => {
  const { marker, env } = fixture();
  const result = spawnSync('bash', ['scripts/notifications/run-business-alerts.sh'], {
    env: { ...env, BUSINESS_ALERT_DATABASE_URL: 'postgresql://[invalid/postgres' }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.equal(existsSync(marker), false);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Business alert database configuration does not match the expected environment.\n');
});
