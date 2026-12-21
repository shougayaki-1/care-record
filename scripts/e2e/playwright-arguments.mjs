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

// The regular local runner stays unsharded. The two CI jobs are the only
// callers of this explicit mode and each owns a fresh runner/DB/app.
export function ciMobileShard(args, env) {
  if (args[0] !== '--ci-mobile-shard') return null;
  if (args.length !== 2 || !['1', '2'].includes(args[1])
    || env.GITHUB_ACTIONS !== 'true' || env.CI !== 'true' || env.APP_ENV !== 'test'
    || env.E2E_PROJECT !== undefined || env.DOCKER_HOST || env.DOCKER_CONTEXT || env.DOCKER_CONFIG) {
    throw new Error('Full Mobile shards require exactly shard 1 or 2 in the isolated GitHub Actions job.');
  }
  return Number(args[1]);
}
