const imageSpec = 'tests/report-attachment-positive-private.spec.ts';
const branch = 'dots/issue-155-http-session-boundary';

// Explicitly scoped CI opt-in on an existing non-deploying branch. Its mobile
// job and all other PRs still use the normal runner without the special writer.
export function selectImageFixture(env, suite, files, readPullRequest = () => undefined) {
  if (env.CARE_RECORD_ATTACHMENT_PROOF_LOCAL || env.CARE_REPORT_IMAGE_WRITER_ENABLED ||
      Object.keys(env).some(key => /^CARE_REPORT_IMAGE_(?:WRITER|VERIFIER)_(?:ID|EMAIL|PASSWORD)$/.test(key))) {
    throw new Error('Do not pass pre-existing image writer settings to the disposable runner.');
  }
  const local = env.CARE_155_EXPLICIT_DISPOSABLE === 'true' && env.GITHUB_ACTIONS !== 'true'
    && env.E2E_PROJECT === 'chromium' && files.length === 1 && files[0] === imageSpec;
  const hosted = env.CI === 'true' && env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'pull_request'
    && env.GITHUB_REPOSITORY === 'shougayaki-1/care-record' && env.GITHUB_HEAD_REF === branch
    && env.E2E_PROJECT === 'chromium' && suite === 'all' && files.length === 0;
  if (local) return true;
  if (hosted) {
    if (env.GITHUB_RUN_ATTEMPT !== '1') throw new Error('The isolated attachment proof is not replayed on a workflow rerun.');
    const event = readPullRequest();
    if (!['opened', 'synchronize', 'reopened'].includes(event?.action)
      || event?.pull_request?.draft !== true
      || event?.pull_request?.head?.repo?.full_name !== env.GITHUB_REPOSITORY
      || event.pull_request.head.ref !== branch
      || event.pull_request.base?.repo?.full_name !== env.GITHUB_REPOSITORY
      || event.pull_request.base.ref !== 'main') {
      throw new Error('The attachment fixture requires the exact same-repository draft branch targeting main.');
    }
    return true;
  }
  if (env.CARE_155_EXPLICIT_DISPOSABLE === 'true' || files.includes(imageSpec)) {
    throw new Error('The image proof requires the selected disposable Chromium fixture.');
  }
  return false;
}
