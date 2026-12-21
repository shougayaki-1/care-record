export const criticalFiles = [
  'tests/auth.spec.ts',
  'tests/workspace-routing.spec.ts',
  'tests/staff-features.spec.ts',
  'tests/tenant-isolation.spec.ts',
];

export function playwrightArguments(suite, files = [], project) {
  if (!['critical', 'all'].includes(suite)) {
    throw new Error(`Unknown E2E suite "${suite}". Use "critical" or "all".`);
  }
  if (files.some(file => !/^tests\/[A-Za-z0-9-]+\.spec\.ts$/.test(file))) {
    throw new Error('Optional E2E test files must be paths such as tests/auth.spec.ts.');
  }
  if (project !== undefined && !['chromium', 'mobile-chrome'].includes(project)) {
    throw new Error('E2E_PROJECT must be chromium or mobile-chrome.');
  }
  if (suite === 'critical' && project && project !== 'chromium') {
    throw new Error('The critical E2E suite only supports chromium.');
  }
  const selectedProject = suite === 'critical' ? 'chromium' : project;
  return ['test', ...(selectedProject ? [`--project=${selectedProject}`] : []),
    ...(files.length ? files : suite === 'critical' ? criticalFiles : [])];
}

// Deliberately outside the required all/critical runs. Both sides of the
// experiment use the same full Mobile project, one worker, and CI retry count.
function mobilePilotArguments(args) {
  return [...playwrightArguments('all', [], 'mobile-chrome'), '--workers=1', '--retries=1', '--reporter=json',
    ...(args[1] === 'baseline' ? [] : ['--shard=' + args[1]])];
}

function requireMobilePilotSample(args) {
  if (args.length !== 2 || !['baseline', '1/2', '2/2'].includes(args[1])) {
    throw new Error('The Mobile pilot requires exactly one sample: baseline, 1/2, or 2/2.');
  }
}

export function localMobilePilotArguments(args, env) {
  if (args[0] !== '--local-mobile-pilot') return null;
  requireMobilePilotSample(args);
  if (env.CI || env.GITHUB_ACTIONS || env.VERCEL || env.DOCKER_HOST || env.DOCKER_CONTEXT || env.DOCKER_CONFIG
    || (env.APP_ENV && !['local', 'test'].includes(env.APP_ENV))
    || (env.E2E_PROJECT !== undefined && env.E2E_PROJECT !== 'mobile-chrome')) {
    throw new Error('The Mobile shard pilot requires a local shell and the current local Docker context.');
  }
  return mobilePilotArguments(args);
}

// The isolated public-VM experiment is one guarded update from the original
// Draft head, not a reusable job for subsequent branch updates.
export function githubMobilePilotArguments(args, env, readEvent) {
  if (args[0] !== '--github-mobile-pilot') return null;
  requireMobilePilotSample(args);
  const repo = 'shougayaki-1/care-record';
  const branch = 'dots/issue-395-mobile-ab-20261221';
  const originalHead = '06f73c6e4ac5205d62145fe8a3eb373194bdc42e';
  const restriction = 'Hosted Mobile pilot requires the exact approved public Draft update.';
  if (env.GITHUB_ACTIONS !== 'true' || env.CI !== 'true' || env.GITHUB_EVENT_NAME !== 'pull_request'
    || env.GITHUB_REPOSITORY !== repo || env.GITHUB_HEAD_REF !== branch || env.GITHUB_BASE_REF !== 'main'
    || env.GITHUB_RUN_ATTEMPT !== '1' || env.DOCKER_HOST || env.DOCKER_CONTEXT || env.DOCKER_CONFIG) {
    throw new Error(restriction);
  }
  let event;
  try {
    event = readEvent();
  } catch {
    throw new Error(restriction);
  }
  const pr = event?.pull_request;
  if (event?.action !== 'synchronize' || event.number !== 399 || event.before !== originalHead
    || typeof event.after !== 'string' || !/^[a-f0-9]{40}$/.test(event.after)
    || event.after === originalHead || event.after !== pr?.head?.sha
    || event.repository?.full_name !== repo || event.repository?.private !== false
    || pr?.draft !== true || pr?.head?.ref !== branch || pr?.head?.repo?.full_name !== repo
    || pr?.head?.repo?.private !== false || pr?.base?.ref !== 'main' || pr?.base?.repo?.full_name !== repo) {
    throw new Error(restriction);
  }
  return mobilePilotArguments(args);
}
