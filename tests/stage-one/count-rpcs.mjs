// Opt-in instrumentation for the isolated test server. Count categories only.
// Do not record paths, bodies, headers, identifiers or database responses.
import { subscribe } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';

if (process.env.APP_ENV !== 'test' || process.env.E2E_TEST_ENV !== 'true' ||
    process.env.EXTERNAL_INTEGRATIONS_ENABLED !== 'false' || process.env.AI_IMPORT_ENABLED !== 'false' ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.E2E_SUPABASE_TARGET_URL ?? '') ||
    !process.env.MATRIX_COUNTERS) throw new Error('Requires dedicated local comparison');
const record = label => appendFileSync(process.env.MATRIX_COUNTERS, label + '\n', { mode: 0o600 });
record(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED === 'true' ? 'enabled' : 'disabled');
subscribe('undici:request:create', ({ request }) => {
  const path = request.path.split('?', 1)[0];
  if (!path.includes('/rest/v1/rpc/')) return;
  if (path.endsWith('/save_report_versioned')) record('save');
  if (/attendance_v2/i.test(path)) record('attendance');
});
