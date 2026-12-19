export const IMAGE_PROOF_SPEC = 'tests/report-attachment-positive-private.spec.ts';
export const IMAGE_PROOF_BRANCH = 'refs/heads/dots/issue-155-http-session-boundary';
const repository = 'shougayaki-1/care-record';
const owner = 'shougayaki-1';
const workflowRef = `${repository}/.github/workflows/ci.yml@${IMAGE_PROOF_BRANCH}`;
const sha = /^[0-9a-f]{40}$/;
const positive = /^[1-9][0-9]{0,19}$/;

// run_number is unique per canonical workflow, and an attempt never changes it
// when rerun. The run's actual GitHub run_id is allocated only after dispatch;
// this check neither predicts that ID nor writes a lease or approval anywhere.
export function assertHostedImageProof(env) {
  if (env.CARE_155_HOSTED_IMAGE_PROOF !== 'true' || env.CI !== 'true' || env.GITHUB_ACTIONS !== 'true'
      || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_SERVER_URL !== 'https://github.com'
      || env.GITHUB_REPOSITORY !== repository || env.GITHUB_REPOSITORY_OWNER !== owner
      || env.GITHUB_REF !== IMAGE_PROOF_BRANCH || env.GITHUB_REF_TYPE !== 'branch' || env.GITHUB_WORKFLOW_REF !== workflowRef
      || env.GITHUB_ACTOR !== owner || env.GITHUB_TRIGGERING_ACTOR !== owner) {
    throw new Error('image_proof_scope_denied');
  }
  if (env.GITHUB_RUN_ATTEMPT !== '1' || !positive.test(env.GITHUB_RUN_ID ?? '')
      || !positive.test(env.CARE_155_APPROVED_RUN_NUMBER ?? '')
      || env.GITHUB_RUN_NUMBER !== env.CARE_155_APPROVED_RUN_NUMBER) {
    throw new Error('image_proof_run_denied');
  }
  const head = env.CARE_155_APPROVED_HEAD ?? '';
  const base = env.CARE_155_APPROVED_MAIN ?? '';
  if (!sha.test(head) || !sha.test(base) || base === head
      || env.GITHUB_SHA !== head || env.GITHUB_WORKFLOW_SHA !== head) {
    throw new Error('image_proof_sha_denied');
  }
  return { head, base };
}

export function selectImageFixture(env, suite, files) {
  if (env.CARE_RECORD_ATTACHMENT_PROOF_LOCAL || env.CARE_REPORT_IMAGE_WRITER_ENABLED ||
      Object.keys(env).some(key => /^CARE_REPORT_IMAGE_(?:WRITER|VERIFIER)_(?:ID|EMAIL|PASSWORD)$/.test(key))) {
    throw new Error('Do not pass pre-existing image writer settings to the disposable runner.');
  }
  if (env.CARE_155_HOSTED_IMAGE_PROOF === 'true') {
    assertHostedImageProof(env);
    if (env.E2E_PROJECT !== 'chromium' || suite !== 'all' || files.length !== 1 || files[0] !== IMAGE_PROOF_SPEC) {
      throw new Error('image_proof_requires_exact_spec');
    }
    return true;
  }
  if (env.CARE_155_EXPLICIT_DISPOSABLE === 'true' || files.includes(IMAGE_PROOF_SPEC)) {
    throw new Error('image_proof_not_authorized');
  }
  return false;
}
