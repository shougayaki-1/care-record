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
  expect(config.regions).toEqual(["hnd1"]);
  expect(config.crons).toEqual(enabled ? [{ path: '/api/cron/archive-audit-v2?mode=health', schedule }] : []);
});

const dailySettings = {
  VERCEL_ENV: 'production', APP_ENV: 'production', AUDIT_ARCHIVE_MODE: 'v2',
  AUDIT_ARCHIVE_STORAGE_AUTH: 'vercel-wif', EXTERNAL_INTEGRATIONS_ENABLED: 'true',
  AUDIT_WRITER_PUBLISH_ENABLED: 'true', AUDIT_WRITER_DAILY_ENABLED: 'true',
};
it.each(['', ...Object.keys(dailySettings), 'AUDIT_WRITER_HEALTH_SCHEDULE'])('requires every daily guard, varying %s', async key => {
  for (const [name, value] of Object.entries(dailySettings)) vi.stubEnv(name, value);
  vi.stubEnv('AUDIT_WRITER_HEALTH_SCHEDULE', undefined);
  if (key) vi.stubEnv(key, key === 'AUDIT_WRITER_HEALTH_SCHEDULE' ? '0 0 * * *' : undefined);
  const { config } = await import('../../../../../audit-writer/vercel');
  expect(config.crons).toEqual(key ? [] : [{ path: '/api/cron/archive-audit-v2', schedule: '15 0 * * *' }]);
});
