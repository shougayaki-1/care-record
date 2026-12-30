// #455 native two-session regression, not authenticated business acceptance.
// Only the dedicated ephemeral GitHub database job may run it. Immutable
// synthetic rows are retained until that job destroys its own database.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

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
const org = randomUUID(), other = randomUUID(), employer = randomUUID(), office = randomUUID(), worker = randomUUID(), neighbor = randomUUID();
const scope = (o = org, w = worker) => `'${o}','${employer}','${office}','${w}','2028-01-29','2028-03-05','time'`;
const pin = (o = org, w = worker) => sql(`SELECT private.attendance_v2_dependency_snapshot(${scope(o, w)})->>'pin';`);
const receipt = k => `SELECT private.attendance_v2_capture_actual_change('manual-revision','${k}','${org}','${employer}','${office}','${worker}','2028-02-01',1);`;
const checkpoint = (id, expected, o = org) => `SELECT private.attendance_v2_dependency_checkpoint('${id}',${scope(o)},'${expected}')->>'status';`;
assert.equal(sql(`SELECT current_database()='postgres' AND current_user='postgres' AND to_regprocedure('private.attendance_v2_dependency_checkpoint(uuid,uuid,uuid,uuid,uuid,date,date,text,text,boolean)') IS NOT NULL;`), 't');
sql(`BEGIN; INSERT INTO public.organizations(id,name) VALUES('${org}','Synthetic #455 concurrency A'),('${other}','Synthetic #455 concurrency B'); INSERT INTO private.attendance_v2_office_controls(organization_id,mode,state_version) VALUES('${org}','formal',1),('${other}','formal',1); COMMIT;`);
const old = pin(), unchanged = pin(org, neighbor), independent = pin(other);
for (const v of [old, unchanged, independent]) assert.match(v, /^[a-f0-9]{64}$/);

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
async function waitFor(condition, message) {
  const deadline = performance.now() + 7000;
  while (!condition()) {
    assert.ok(performance.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
const tag = randomUUID();
const aName = `455-a-${tag}`, bName = `455-b-${tag}`;
const a = session(aName), b = session(bName);
const req = randomUUID(), key = randomUUID();
try {
  a.child.stdin.write(`BEGIN; ${receipt(key)} SELECT '455_RECEIPT_HELD';\n`);
  await waitFor(() => a.output().includes('455_RECEIPT_HELD'), 'writer did not acquire receipt lock');
  // A's uncommitted receipt must not leak into another statement snapshot.
  assert.equal(pin(), old);
  b.child.stdin.end(`BEGIN; ${checkpoint(req, old)} COMMIT;\n`);
  await waitFor(() => sql(`SELECT count(*) FROM pg_stat_activity b CROSS JOIN pg_stat_activity a WHERE b.application_name='${bName}' AND a.application_name='${aName}' AND b.wait_event_type='Lock' AND a.pid=ANY(pg_blocking_pids(b.pid));`) === '1', 'checkpoint did not wait on exact writer');
  // Independent tenant must progress while A retains its own org lock.
  assert.equal(sql(checkpoint(randomUUID(), independent, other)), 'observed');
  a.child.stdin.end('COMMIT;\n');
  assert.equal(await a.done, 0, 'writer commit failed');
  assert.equal(await b.done, 0, 'checkpoint transaction failed');
  assert.equal(b.output().trim(), 'stale');
  assert.notEqual(pin(), old);
  assert.equal(pin(org, neighbor), unchanged);
  assert.equal(pin(other), independent);
  assert.equal(sql(`SELECT outcome FROM private.attendance_v2_dependency_observations WHERE request_id='${req}';`), 'stale');
  const replay = sql(`SELECT private.attendance_v2_dependency_checkpoint('${req}',${scope()},'${old}')->>'currentStatus';`);
  assert.equal(replay, 'stale');
  const after = pin();
  const rollbackKey = randomUUID();
  sql(`BEGIN; ${receipt(rollbackKey)} ROLLBACK;`);
  assert.equal(pin(), after);
  assert.equal(sql(`SELECT count(*) FROM private.attendance_v2_dependency_receipts WHERE organization_id='${org}' AND source_key='manual-revision:${rollbackKey}';`), '0');
  assert.equal(sql(`SELECT count(*) FROM private.attendance_v2_actual_change_receipts WHERE organization_id='${org}' AND source_key='${rollbackKey}';`), '0');
  console.log('PASS #455: exact writer lock, committed stale CAS/replay, independent scope progress, atomic rollback (native fixture only)');
} finally {
  // Own psql processes only; ending stdin naturally rolls back any open transaction.
  a.child.stdin.end(); b.child.stdin.end();
  await Promise.all([a.done, b.done]);
}

// Exercise the receipt commit between a lease owner's initial read and
// its final check. Only the GitHub-only fixture guarded above is used.
const target = sql(`SELECT private.attendance_v2_recalc_register(
  '${org}','${employer}','${office}','${worker}','payroll-period',
  '2028-02-01','2028-03-01','2028-01-29','2028-03-05','time');`);
assert.match(target, /^[0-9a-f-]{36}$/);
const claim = () => JSON.parse(sql(`SELECT private.attendance_v2_recalc_step('${target}','claim',null,null,60000);`));
const leased = claim();
assert.equal(leased.status, 'claimed');
assert.equal(leased.basis, pin());
const finish = lease => `SELECT private.attendance_v2_recalc_step('${target}','observed','${lease}')->>'status';`;
const writerName = `455-change-${tag}`, finisherName = `455-finish-${tag}`;
const writer = session(writerName), finisher = session(finisherName);
try {
  writer.child.stdin.write(`BEGIN; ${receipt(randomUUID())} SELECT '455_NEXT_HELD';\n`);
  await waitFor(() => writer.output().includes('455_NEXT_HELD'), 'second receipt did not acquire the lock');
  finisher.child.stdin.end(`BEGIN; ${finish(leased.lease)} COMMIT;\n`);
  await waitFor(() => sql(`SELECT count(*) FROM pg_stat_activity f CROSS JOIN pg_stat_activity w
    WHERE f.application_name='${finisherName}' AND w.application_name='${writerName}'
      AND f.wait_event_type='Lock' AND w.pid=ANY(pg_blocking_pids(f.pid));`) === '1',
  'completion did not wait on the receipt writer');
  writer.child.stdin.end('COMMIT;\n');
  assert.equal(await writer.done, 0, 'receipt commit failed');
  assert.equal(await finisher.done, 0, 'completion failed');
  assert.equal(finisher.output().trim(), 'stale');
  assert.equal(sql(`SELECT status FROM private.attendance_v2_recalc_events WHERE target_id='${target}'
    ORDER BY revision DESC LIMIT 1;`), 'queued');
  const latest = claim();
  assert.equal(latest.status, 'claimed');
  assert.notEqual(latest.lease, leased.lease);
  assert.notEqual(latest.basis, leased.basis);
  assert.equal(latest.basis, pin());
  assert.equal(sql(finish(leased.lease)), 'stale');
  assert.equal(claim().status, 'running');
  assert.equal(sql(finish(latest.lease)), 'observed');
  console.log('PASS #455 receipt race: stale completion released its lease and only the fresh basis completed');
} finally {
  writer.child.stdin.end(); finisher.child.stdin.end();
  await Promise.all([writer.done, finisher.done]);
}
