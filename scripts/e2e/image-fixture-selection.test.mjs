import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectImageFixture } from './image-fixture-selection.mjs';

const job = {
  CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_RUN_ATTEMPT: '1',
  GITHUB_REPOSITORY: 'shougayaki-1/care-record', GITHUB_HEAD_REF: 'dots/issue-155-http-session-boundary', E2E_PROJECT: 'chromium',
};
const event = () => ({
  action: 'opened', pull_request: { draft: true,
    head: { repo: { full_name: job.GITHUB_REPOSITORY }, ref: job.GITHUB_HEAD_REF },
    base: { repo: { full_name: job.GITHUB_REPOSITORY }, ref: 'main' },
  },
});
const spec = 'tests/report-attachment-positive-private.spec.ts';

test('existing full PR E2E selects the exact guarded desktop image fixture', () => {
  assert.equal(selectImageFixture(job, 'all', [], event), true);
});
test('fork matches, absent event evidence and attempts after the first cannot run the proof', () => {
  const fork = event();
  fork.pull_request.head.repo.full_name = 'example/care-record';
  assert.throws(() => selectImageFixture(job, 'all', [], () => fork), /same-repository/);
  assert.throws(() => selectImageFixture(job, 'all', []), /same-repository/);
  const nondraft = event();
  nondraft.pull_request.draft = false;
  assert.throws(() => selectImageFixture(job, 'all', [], () => nondraft), /same-repository/);
  assert.throws(() => selectImageFixture({ ...job, GITHUB_RUN_ATTEMPT: '2' }, 'all', [], event), /not replayed/);
});
test('ordinary mobile, main and other PRs retain disabled writer defaults', () => {
  for (const delta of [
    { E2E_PROJECT: 'mobile-chrome' }, { GITHUB_HEAD_REF: 'another-branch' }, { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch' }, { GITHUB_REPOSITORY: 'example/care-record' },
  ]) assert.equal(selectImageFixture({ ...job, ...delta }, 'all', []), false);
  assert.equal(selectImageFixture(job, 'critical', []), false);
});
test('pre-existing credentials and accidental targeted runs are rejected before stack start', () => {
  assert.throws(() => selectImageFixture({ ...job, CARE_REPORT_IMAGE_WRITER_ID: 'must-not-be-read' }, 'all', []), /pre-existing/);
  assert.throws(() => selectImageFixture({ ...job, CARE_RECORD_ATTACHMENT_PROOF_LOCAL: 'true' }, 'all', []), /pre-existing/);
  assert.throws(() => selectImageFixture(job, 'all', [spec]), /selected disposable/);
  assert.throws(() => selectImageFixture({ CARE_155_EXPLICIT_DISPOSABLE: 'true', E2E_PROJECT: 'mobile-chrome' }, 'all', [spec]), /selected disposable/);
});
test('exact explicit local browser and spec do not activate on other local tasks', () => {
  assert.equal(selectImageFixture({ CARE_155_EXPLICIT_DISPOSABLE: 'true', E2E_PROJECT: 'chromium' }, 'all', [spec]), true);
  assert.equal(selectImageFixture({ E2E_PROJECT: 'chromium' }, 'all', []), false);
});
