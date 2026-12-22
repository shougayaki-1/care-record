// Default deployments have no schedules. Inventory publishing is always manual.
const schedule = process.env.AUDIT_WRITER_HEALTH_SCHEDULE;
const readOnly = process.env.AUDIT_WRITER_PUBLISH_ENABLED === 'false'
  && process.env.AUDIT_ARCHIVE_MODE === 'inventory'
  && process.env.VERCEL_ENV === 'production';

const daily = process.env.AUDIT_WRITER_DAILY_ENABLED === 'true'
  && process.env.VERCEL_ENV === 'production'
  && process.env.APP_ENV === 'production'
  && process.env.AUDIT_ARCHIVE_MODE === 'v2'
  && process.env.AUDIT_ARCHIVE_STORAGE_AUTH === 'vercel-wif'
  && process.env.EXTERNAL_INTEGRATIONS_ENABLED === 'true'
  && process.env.AUDIT_WRITER_PUBLISH_ENABLED === 'true'
  && !schedule;

export const config = {
  framework: 'nextjs',
  regions: ['hnd1'],
  installCommand: 'cd .. && npm ci',
  buildCommand: 'cd .. && npm run build -- audit-writer',
  git: { deploymentEnabled: false },
  crons: readOnly && schedule
    ? [{ path: '/api/cron/archive-audit-v2?mode=health', schedule }]
    : daily ? [{ path: '/api/cron/archive-audit-v2', schedule: '15 0 * * *' }] : [],
};
