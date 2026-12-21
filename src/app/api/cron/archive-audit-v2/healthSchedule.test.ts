import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([
  ['production', 'inventory', 'false', undefined, false],
  ['production', 'inventory', undefined, '0 0 * * *', false],
  ['production', 'inventory', 'true', '0 0 * * *', false],
  ['production', 'v2', 'false', '0 0 * * *', false],
  ['preview', 'inventory', 'false', '0 0 * * *', false],
  ['production', 'inventory', 'false', '0 0 * * *', true],
] as const)('limits the health schedule to explicit read-only deployments #%#', async (env, mode, publish, schedule, enabled) => {
  vi.stubEnv('VERCEL_ENV', env);
  vi.stubEnv('AUDIT_ARCHIVE_MODE', mode);
  vi.stubEnv('AUDIT_WRITER_PUBLISH_ENABLED', publish);
  vi.stubEnv('AUDIT_WRITER_HEALTH_SCHEDULE', schedule);
  const { config } = await import('../../../../../audit-writer/vercel');
  expect(config.git.deploymentEnabled).toBe(false);
  expect(config.crons).toEqual(enabled ? [{ path: '/api/cron/archive-audit-v2?mode=health', schedule }] : []);
});
