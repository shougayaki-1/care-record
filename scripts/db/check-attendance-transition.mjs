import { spawnSync } from 'node:child_process';
import { afterTransition, beforeTransition } from './attendance-transition-fixture.mjs';

const [container, phase] = process.argv.slice(2);
if (!/^supabase_db_care-record-owner-add-test-[a-z0-9]+$/.test(container ?? '')
    || !['before', 'after'].includes(phase) || process.env.APP_ENV !== 'test') {
  throw new Error('Pass a dedicated disposable CI database, test environment and before/after stage.');
}
const input = phase === 'before' ? beforeTransition() : afterTransition();
const result = spawnSync('docker', [
  'exec', '-i', container, 'psql', '-XqAt', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
], { input, timeout: 540_000, encoding: 'utf8' });
// Keep all SQL, session context, IDs and statement contents out of CI logs.
if (result.error || result.status !== 0) {
  const reason = result.error?.code ?? result.stderr?.match(/^ERROR: (?: )?([A-Za-z .]+)$/m)?.[1];
  const known = [
    'Incomplete previous payroll history',
    'Current recipient and manager must retain both editions and the difference',
    'Release modified existing evidence or reissued an output',
    'Stopped historical disclosure reopened', 'Recipient revocation must preserve authorized manager history',
    'The historical CSV must retain its original record and its digest',
    'Confirmed schedule must reopen for the same worker and authorized manager',
    'ETIMEDOUT', 'ENOENT',
  ];
  throw new Error('Payroll transition ' + phase + ' failed. ' + (known.includes(reason) ? reason : 'Check the isolated fixture.'));
}
console.log('PASS payroll history and evidence ' + phase);
