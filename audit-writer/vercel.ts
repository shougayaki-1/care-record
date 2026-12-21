// Default deployments have no schedules. Only the existing read path is eligible.
const schedule = process.env.AUDIT_WRITER_HEALTH_SCHEDULE;
const readOnly = process.env.AUDIT_WRITER_PUBLISH_ENABLED === 'false'
  && process.env.AUDIT_ARCHIVE_MODE === 'inventory'
  && process.env.VERCEL_ENV === 'production';

export const config = {
  framework: 'nextjs',
  installCommand: 'cd .. && npm ci',
  buildCommand: 'cd .. && npm run build -- audit-writer',
  git: { deploymentEnabled: false },
  crons: readOnly && schedule
    ? [{ path: '/api/cron/archive-audit-v2?mode=health', schedule }]
    : [],
};
