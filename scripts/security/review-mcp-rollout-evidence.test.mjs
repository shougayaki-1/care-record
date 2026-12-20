import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./review-mcp-rollout-evidence.mjs', import.meta.url));
const day = '2026-12-20';
const gates = ['public_contract_and_business_access', 'reauthentication_and_revocation', 'log_delivery_and_retention',
  'emergency_stop_read', 'emergency_stop_write', 'recovery_and_user_notice', 'external_ai_processing_conditions'];

function fixture() {
  const target = { revision: 'a'.repeat(40), environment: 'production', scopeAlias: 'SYNTH_A',
    policyRevision: 'POLICY_A', settingsRevision: 'SETTINGS_A' };
  const evidence = Object.fromEntries(gates.map((gate, index) => [gate, { target: { ...target },
    layer: index === gates.length - 1 ? 'approved_policy_record' : 'target_environment',
    result: 'pass', ref: 'EV-' + (index + 1), observedOn: day, expiresOn: '2026-12-30' }]));
  return { version: 1, target, evidence };
}

function run(input, asOf = day) {
  const result = spawnSync(process.execPath, [cli, asOf], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', timeout: 5000
  });
  assert.ifError(result.error);
  assert.equal(result.stderr, '');
  const data = JSON.parse(result.stdout);
  assert.equal(data.rolloutAuthorized, false);
  assert.equal(result.status, data.decision === 'ready_for_human_review' ? 0 : 1);
  return data;
}

test('matching fresh synthetic metadata only reaches human review', () => {
  assert.deepEqual(run(fixture()), { decision: 'ready_for_human_review', rolloutAuthorized: false, issues: [] });
});

test('tests or evidence from the wrong environment do not satisfy target checks', () => {
  const input = fixture();
  input.evidence.public_contract_and_business_access.layer = 'synthetic';
  input.evidence.reauthentication_and_revocation.target.environment = 'staging';
  assert.deepEqual(run(input).issues, [
    'public_contract_and_business_access:wrong_layer', 'reauthentication_and_revocation:target_mismatch'
  ]);
});

test('changing only settings, policy, scope or source revision invalidates the old evidence', () => {
  for (const [key, value] of [['settingsRevision', 'SETTINGS_B'], ['policyRevision', 'POLICY_B'],
    ['scopeAlias', 'SYNTH_B'], ['revision', 'b'.repeat(40)]]) {
    const input = fixture();
    input.target[key] = value;
    assert.deepEqual(run(input).issues, gates.map((gate) => gate + ':target_mismatch'));
  }
});

test('write stop does not substitute for read stop or for policy approval', () => {
  const input = fixture();
  input.evidence.emergency_stop_read = null;
  input.evidence.external_ai_processing_conditions.layer = 'target_environment';
  assert.deepEqual(run(input).issues, ['emergency_stop_read:missing', 'external_ai_processing_conditions:wrong_layer']);
});

test('copying a record reference does not cover two checks', () => {
  const input = fixture();
  input.evidence.emergency_stop_write.ref = input.evidence.emergency_stop_read.ref;
  assert.deepEqual(run(input).issues, ['emergency_stop_write:duplicate_reference']);
});

test('expired evidence and a recorded hold prevent progression', () => {
  const input = fixture();
  input.evidence.log_delivery_and_retention.observedOn = '2026-12-01';
  input.evidence.log_delivery_and_retention.expiresOn = '2026-12-19';
  input.evidence.external_ai_processing_conditions.result = 'hold';
  assert.deepEqual(run(input).issues, ['log_delivery_and_retention:expired', 'external_ai_processing_conditions:not_confirmed']);
});

test('does not echo unexpected metadata or accept invalid dates and oversized input', () => {
  const input = fixture();
  input.target.unexpected = 'do-not-output-example';
  assert.deepEqual(run(input).issues, ['invalid_document']);
  assert.doesNotMatch(JSON.stringify(run(input)), /do-not-output-example/);
  assert.deepEqual(run(fixture(), '2026-02-30').issues, ['invalid_as_of']);
  assert.deepEqual(run('x'.repeat(17 * 1024)).issues, ['invalid_document']);
});
