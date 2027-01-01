// #455 native two-session regression, not authenticated business acceptance.
// Only the dedicated ephemeral GitHub database job may run it. Immutable
// synthetic rows are retained until that job destroys its own database.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { exerciseRecalculation } from './attendance-recalculation-scenario.mjs';
import { exercisePayrollConcurrency } from './attendance-payroll-scenario.mjs';
import { exerciseShiftLimitConcurrency } from './attendance-shift-limit-scenario.mjs';

const container = process.argv[2];
const run = process.env.GITHUB_RUN_ID;
const attempt = process.env.GITHUB_RUN_ATTEMPT;
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.match(run ?? '', /^\d+$/);
assert.match(attempt ?? '', /^\d+$/);
assert.equal(container, `supabase_db_care-record-owner-add-test-${run}a${attempt}`);
const args = ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'];
const limits = "SET statement_timeout='15s'; SET lock_timeout='10s'; SET idle_in_transaction_session_timeout='20s';";
function sql(command) {
  const result = spawnSync('docker', args, { input: `${limits}\n${command}`, encoding: 'utf8', timeout: 20_000 });
  assert.equal(result.status, 0, 'native disposable query failed');
  return result.stdout.trim();
}
function session(name) {
  const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  child.stderr.resume();
  child.stdin.on('error', () => {});
  child.stdout.on('data', chunk => { output += chunk; });
  const done = new Promise(resolve => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  child.stdin.write(`${limits} SET application_name='${name}';\n`);
  return { child, done, output: () => output };
}

await exerciseRecalculation({ sql, session });
await exercisePayrollConcurrency({ sql, session });
await exerciseShiftLimitConcurrency({ sql, session });
