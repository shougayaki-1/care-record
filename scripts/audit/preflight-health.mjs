// A one-time transport check. Never signal successful archive health before cutover.
import { observeHealth } from './observe-health.mjs';

const category = await observeHealth(
  'production', 'https://care-record-audit-writer.vercel.app', process.env.AUDIT_PREFLIGHT_SECRET,
);
if (category === 'archive_incomplete') {
  console.log('preflight_read_confirmed archive_incomplete');
} else {
  console.error('preflight_unexpected_state');
  process.exitCode = 1;
}
