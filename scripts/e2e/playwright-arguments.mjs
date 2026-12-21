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
export function localMobilePilotArguments(args, env) {
  if (args[0] !== '--local-mobile-pilot') return null;
  if (args.length !== 2 || !['baseline', '1/2', '2/2'].includes(args[1])) {
    throw new Error('Use --local-mobile-pilot with baseline, 1/2, or 2/2 only.');
  }
  if (env.CI || env.GITHUB_ACTIONS || env.VERCEL || env.DOCKER_HOST || env.DOCKER_CONTEXT || env.DOCKER_CONFIG
    || (env.APP_ENV && !['local', 'test'].includes(env.APP_ENV))
    || (env.E2E_PROJECT !== undefined && env.E2E_PROJECT !== 'mobile-chrome')) {
    throw new Error('The Mobile shard pilot requires a local shell and the current local Docker context.');
  }

  return [...playwrightArguments('all', [], 'mobile-chrome'), '--workers=1', '--retries=1', '--reporter=json',
    ...(args[1] === 'baseline' ? [] : ['--shard=' + args[1]])];
}
