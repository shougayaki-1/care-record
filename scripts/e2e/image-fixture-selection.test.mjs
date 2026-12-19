import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertHostedImageProof, IMAGE_PROOF_BRANCH, IMAGE_PROOF_SPEC, selectImageFixture } from './image-fixture-selection.mjs';

const head = '2'.repeat(40);
const base = '3'.repeat(40);
const job = {
  CI: 'true', CARE_155_HOSTED_IMAGE_PROOF: 'true', GITHUB_ACTIONS: 'true',
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_NUMBER: '20', GITHUB_RUN_ID: '90210',
  GITHUB_REPOSITORY: 'shougayaki-1/care-record', GITHUB_REPOSITORY_OWNER: 'shougayaki-1',
  GITHUB_ACTOR: 'shougayaki-1', GITHUB_TRIGGERING_ACTOR: 'shougayaki-1',
  GITHUB_SERVER_URL: 'https://github.com', GITHUB_REF_TYPE: 'branch', GITHUB_REF: IMAGE_PROOF_BRANCH,
  GITHUB_WORKFLOW_REF: `shougayaki-1/care-record/.github/workflows/ci.yml@${IMAGE_PROOF_BRANCH}`,
  CARE_155_APPROVED_HEAD: head, GITHUB_SHA: head, GITHUB_WORKFLOW_SHA: head, CARE_155_APPROVED_MAIN: base,
  CARE_155_APPROVED_RUN_NUMBER: '20', E2E_PROJECT: 'chromium',
};

test('permits the exact manual canonical branch, reviewed source and fixed unique run number', () => {
  assert.deepEqual(assertHostedImageProof(job), { head, base });
  assert.equal(selectImageFixture(job, 'all', [IMAGE_PROOF_SPEC]), true);
});
test('ordinary runs have no attachment activation or writer setup', () => {
  for (const event of ['pull_request','push','schedule','workflow_dispatch']) {
    assert.equal(selectImageFixture({ ...job, CARE_155_HOSTED_IMAGE_PROOF: 'false', GITHUB_EVENT_NAME: event }, 'all', []), false);
  }
  for (const event of ['pull_request','push','schedule']) {
    assert.throws(() => selectImageFixture({ ...job, GITHUB_EVENT_NAME: event }, 'all', [IMAGE_PROOF_SPEC]), /scope_denied/);
  }
});
test('noncanonical repository/ref/workflow/actor and changed workflow SHA fail closed', () => {
  for (const delta of [
    { GITHUB_REPOSITORY: 'example/care-record' }, { GITHUB_REF: 'refs/heads/main' }, { GITHUB_WORKFLOW_REF: 'not-ci' },
    { GITHUB_ACTOR: 'someone' }, { GITHUB_TRIGGERING_ACTOR: 'someone' }, { GITHUB_WORKFLOW_SHA: base },
    { CARE_155_APPROVED_MAIN: head }, { GITHUB_SHA: base }, { CARE_155_APPROVED_HEAD: '' },
  ]) assert.throws(() => selectImageFixture({ ...job, ...delta }, 'all', [IMAGE_PROOF_SPEC]), /denied/);
});
test('a second dispatch, a retry and a missing/invalid run number cannot execute the approved attempt', () => {
  for (const delta of [
    { GITHUB_RUN_NUMBER: '21' }, { GITHUB_RUN_ATTEMPT: '2' }, { CARE_155_APPROVED_RUN_NUMBER: '020' },
    { GITHUB_RUN_ID: '' }, { CARE_155_APPROVED_RUN_NUMBER: '' },
  ]) assert.throws(() => selectImageFixture({ ...job, ...delta }, 'all', [IMAGE_PROOF_SPEC]), /run_denied/);
});
test('only the one desktop spec may run, and existing writer inputs are never reused', () => {
  assert.throws(() => selectImageFixture(job, 'all', []), /exact_spec/);
  assert.throws(() => selectImageFixture({ ...job, E2E_PROJECT: 'mobile-chrome' }, 'all', [IMAGE_PROOF_SPEC]), /exact_spec/);
  assert.throws(() => selectImageFixture({}, 'all', [IMAGE_PROOF_SPEC]), /not_authorized/);
  assert.throws(() => selectImageFixture({ ...job, CARE_REPORT_IMAGE_WRITER_ID: 'must-not-be-read' }, 'all', [IMAGE_PROOF_SPEC]), /pre-existing/);
  assert.throws(() => selectImageFixture({ ...job, CARE_RECORD_ATTACHMENT_PROOF_LOCAL: 'true' }, 'all', [IMAGE_PROOF_SPEC]), /pre-existing/);
});
test('the CI job is default off, manual only, and cannot publish reports, persist credentials or exceed desktop scope', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const section = workflow.match(/^  image-proof:\n([\s\S]*?)(?=^  dependencies:)/m)?.[1] ?? '';
  assert.match(workflow, /image_proof:\n[^\n]+\n[^\n]+type: boolean\n[^\n]+default: false/);
  assert.match(section, /github\.event_name == 'workflow_dispatch' && inputs\.image_proof == true/);
  assert.doesNotMatch(section, /actions\/checkout|git submodule/);
  assert.match(section, /http\.followRedirects=false -c http\.extraHeader= -c credential\.helper= -c submodule\.recurse=false/);
  assert.match(section, /fetch --quiet --no-tags --no-recurse-submodules https:\/\/github\.com\/shougayaki-1\/care-record\.git/);
  assert.match(section, /refs\/care155\/review.*GITHUB_SHA/);
  assert.match(section, /refs\/care155\/base.*CARE_155_APPROVED_MAIN/);
  assert.match(section, /checkout --quiet --detach "\$GITHUB_SHA"/);
  assert.match(section, /rev-parse HEAD.*GITHUB_SHA/);
  assert.match(section, /E2E_PROJECT: chromium/);
  assert.match(section, /image-proof-preflight\.mjs/);
  assert.match(section, /image-proof-summary\.mjs/);
  assert.doesNotMatch(section, /upload-artifact|secrets\.|environment:/);
});


test('manual image ref preflight uses anonymous Git with no redirects or inherited credentials', () => {
  const preflight = readFileSync(new URL('./image-proof-preflight.mjs', import.meta.url), 'utf8');
  assert.match(preflight, /GIT_CONFIG_NOSYSTEM: '1'.*GIT_CONFIG_GLOBAL: '\/dev\/null'.*GIT_CONFIG_COUNT: '0'/);
  assert.match(preflight, /GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '\/bin\/false'/);
  assert.match(preflight, /'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG', 'GIT_DIR', 'GIT_WORK_TREE'/);
  assert.match(preflight, /'http\.followRedirects=false', '-c', 'http\.extraHeader='/);
  assert.match(preflight, /'credential\.helper=', '-c', 'submodule\.recurse=false', \.\.\.args/);
  assert.match(preflight, /'ls-remote','--exit-code','https:\/\/github\.com\/shougayaki-1\/care-record\.git'/);
  assert.match(preflight, /console\.error\('image_proof_gate=rejected'\)/);
  assert.doesNotMatch(preflight, /console\.(?:log|error)\((?:result|refs|process\.env)/);
});
