import { observeHealth } from './observe-health.mjs';

// Connect to an independent hourly monitor after environment approval. This
// does not run the archive itself and never prints the API body or secrets.
const environment = process.env.APP_ENV;
const origin = process.env.AUDIT_MONITOR_ORIGIN;
const secret = process.env.CRON_SECRET;
const webhook = process.env.DISCORD_ALERT_WEBHOOK_URL;
const evidence = process.env.EVIDENCE_URL;
const category = await observeHealth(environment, origin, secret);
if (category === 'archive_current') {
  // Only the fixed observation category is logged, not the response.
  process.stdout.write('archive_current\n');
  process.exitCode = 0;
} else {
  try {
    if (!webhook || !['staging', 'production'].includes(environment)) throw new Error();
    const url = new URL(webhook);
    const link = new URL(evidence);
    if (url.protocol !== 'https:' || url.hostname !== 'discord.com' || !url.pathname.startsWith('/api/webhooks/')
      || link.origin !== 'https://github.com' || !/^\/[^/]+\/[^/]+\/actions\/runs\/\d+$/.test(link.pathname)
      || link.search || link.hash) throw new Error();
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: `Critical | ${environment} | ${category} | ${link.href}`, allowed_mentions: { parse: [] } }),
    });
    if (!response.ok) throw new Error();
  } catch { console.error('audit_monitor_notification_failed'); }
  console.error(category);
  process.exitCode = 1;
}
