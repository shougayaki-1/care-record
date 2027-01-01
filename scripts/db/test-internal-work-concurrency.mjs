// Execute the repository's three two-session permutations, never against a shared DB.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { exerciseStaffHistory } from './attendance-staff-scenario.mjs';

const container = process.argv[2];
if (!/^supabase_db_care-record-owner-add-test-[a-z0-9]+$/.test(container ?? '')) {
  throw new Error('A dedicated disposable care-record-owner-add-test stack is required.');
}
const args = ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres',
  '-X', '-At', '-v', 'ON_ERROR_STOP=1'];
function query(sql) {
  const result = spawnSync('docker', args, { input: sql, encoding: 'utf8', timeout: 15_000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function session(name) {
  const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let output = ''; let errors = ''; let sequence = 0;
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { errors += chunk; });
  child.stdin.write(`SET application_name='${name}'; SET statement_timeout='15s';\n`);
  return {
    async execute(sql) {
      const marker = `STEP_COMPLETE_${++sequence}`;
      child.stdin.write(`${sql}\n\\echo ${marker}\n`);
      const deadline = Date.now() + 20_000;
      while (!output.split(/\r?\n/).includes(marker)) {
        if (child.exitCode !== null || child.signalCode !== null) throw new Error(errors || 'Session exited before its step completed');
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${name}`);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    },
    close() { child.stdin.end('ROLLBACK;\n\\q\n'); },
  };
}

for (const filename of ['internal_work_idempotency', 'internal_work_idempotency_rollback', 'internal_work_idempotency_conflict']) {
  const spec = readFileSync(new URL(`../../supabase/tests/isolation/specs/${filename}.spec`, import.meta.url), 'utf8');
  const setup = spec.match(/^setup\s*\n\{([\s\S]*?)^\}\s*\nsession /m)?.[1];
  const steps = new Map([...spec.matchAll(/^step "([^"]+)" \{([\s\S]*?)\}\s*(?=\n(?:step |session |#|permutation )|$)/gm)]
    .map(([, name, sql]) => [name, sql]));
  const permutation = spec.match(/^permutation (.+)$/m)?.[1].match(/"([^"]+)"/g)?.map(name => name.slice(1, -1));
  const finish = filename.endsWith('_rollback') ? 'rollback_writer' : 'commit_writer';
  // This is deliberately a driver for these committed scenarios, not a general spec interpreter.
  assert.ok(setup, `Missing setup: ${filename}`);
  assert.deepEqual(permutation, ['begin_writer', 'save_writer', 'begin_retry', 'save_retry', finish, 'commit_retry', 'check']);
  for (const step of permutation) assert.ok(steps.has(step), `Missing ${step}: ${filename}`);
  query(setup);
  const writer = session('ci-internal-writer');
  const retry = session('ci-internal-retry');
  let pendingRetry;
  try {
    await writer.execute(steps.get('begin_writer'));
    await writer.execute(steps.get('save_writer'));
    await retry.execute(steps.get('begin_retry'));
    pendingRetry = retry.execute(steps.get('save_retry'));
    // Attach a handler immediately while the writer deliberately holds the lock.
    pendingRetry.catch(() => {});
    const deadline = Date.now() + 10_000;
    while (query("SELECT count(*) FROM pg_stat_activity WHERE application_name='ci-internal-retry' AND wait_event_type='Lock'") !== '1') {
      if (Date.now() > deadline) throw new Error('Retry did not wait for the writer lock');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    await writer.execute(steps.get(finish));
    await pendingRetry;
    await retry.execute(steps.get('commit_retry'));
    query(steps.get('check'));
    console.log(`PASS: ${filename} (real lock wait, result, row/key/audit uniqueness)`);
  } finally {
    writer.close();
    await pendingRetry?.catch(() => {});
    retry.close();
  }
}

// #282/#283. Reuse the first dedicated #47 organization and its live session.
// Hold the scheduler lock used by #455. Confirm contention on that
// exact lock before AND after the authenticated source writes have committed.
const org = '47000000-0000-4000-8000-000000000011';
const staff = '47000000-0000-4000-8000-000000000021';
const client = '47000000-0000-4000-8000-000000000081';
query(`INSERT INTO public.clients(id,organization_id,name) VALUES ('${client}','${org}','Synthetic #282');`);
const source = session('ci-282-receipt');
const waiter = session('ci-282-waiter');
const waiting = () => query(`SELECT count(*) FROM pg_stat_activity w CROSS JOIN pg_stat_activity s
  WHERE s.application_name='ci-282-receipt' AND w.application_name='ci-282-waiter'
    AND w.wait_event_type='Lock' AND s.pid=ANY(pg_blocking_pids(w.pid));`) === '1';
let pending;
try {
  const lockWorker = "SELECT pg_advisory_xact_lock(hashtextextended('attendance-v2-period-worker',455));";
  await source.execute(`BEGIN; ${lockWorker}`);
  pending = waiter.execute(lockWorker);
  pending.catch(() => {});
  const deadline = Date.now() + 5_000;
  while (!waiting()) {
    if (Date.now() > deadline) throw new Error('Worker lock was not held by the test transaction');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  const save = `SELECT
    public.save_report_versioned(
      p_organization_id=>'${org}',p_report_id=>NULL,p_client_id=>'${client}',p_shift_id=>NULL,p_segment_id=>NULL,
      p_start_at=>'2026-10-05 09:00+09',p_end_at=>'2026-10-05 10:00+09',p_status=>'pending',
      p_values=>'{"service_time":1}',p_expected_version=>0,p_idempotency_key=>'47000000-0000-4000-8000-000000000082',
      p_session_id=>'issue47-session-1',p_actual_staffs=>'[{"staff_id":"${staff}"}]') AS visit,
    public.save_internal_work_idempotent('${org}','${staff}','47000000-0000-4000-8000-000000000083',
      'Meeting','meeting','2026-10-05 11:00+09','2026-10-05 12:00+09',1,'') AS meeting`;
  const result = query(`BEGIN; SET LOCAL lock_timeout='1s'; SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claims',
      '{"sub":"47000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"issue47-session-1"}',true);
    CREATE TEMP TABLE first_save AS ${save};
    CREATE TEMP TABLE replay AS ${save};
    COMMIT;
    SELECT count(*) FROM first_save a CROSS JOIN replay b
      JOIN public.reports r ON r.id=(b.visit->>'recordId')::uuid
      JOIN public.record_versions v ON v.resource_id=r.id AND v.id=r.current_revision_id
      JOIN public.internal_work_records i ON i.id=(b.meeting->>'id')::uuid
      WHERE r.client_id='${client}' AND r.status='pending' AND v.id=(a.visit->>'revisionId')::uuid
        AND (i.organization_id,i.staff_id,i.work_hours)=('${org}','${staff}',1)
        AND (a.visit->>'recordId',a.meeting->>'id')=(b.visit->>'recordId',b.meeting->>'id')
        AND (a.visit->>'replayed',a.meeting->>'replayed',b.visit->>'replayed',b.meeting->>'replayed')=('false','false','true','true')
        AND (SELECT count(*) FROM public.audit_events WHERE organization_id='${org}' AND action_type='report.create' AND resource_id=r.id::text)=1
        AND (SELECT count(*) FROM public.audit_events WHERE organization_id='${org}' AND action_type='internal_work.create' AND resource_id=i.id::text)=1;`);
  assert.equal(result.split(/\r?\n/).at(-1), '1', 'source versions, replay or audit mismatch');
  assert.equal(query(`SELECT count(*) FROM private.attendance_v2_recalc_targets t
    JOIN private.attendance_recalc_progress p USING(target_id)
    WHERE t.organization_id='${org}' AND t.worker_id='${staff}' AND t.effect='time'
      AND t.period_start='2026-10-05' AND p.state='queued';`), '1', 'source day was not queued exactly once');
  assert.ok(waiting(), 'worker lock was released before source verification');
  await source.execute('ROLLBACK;');
  await pending;
  console.log('PASS #282: versioned visit and internal work committed and replayed during #455 contention');
} finally {
  source.close();
  await pending?.catch(() => {});
  waiter.close();
}

await exerciseStaffHistory({ query, session, org, client });
