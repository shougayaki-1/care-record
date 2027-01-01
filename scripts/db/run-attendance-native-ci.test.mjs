import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const runner=new URL('./run-attendance-native-ci.mjs',import.meta.url);
test('attendance runner rejects non-CI process before calling Docker',()=>{
  const r=spawnSync(process.execPath,[runner.pathname],{env:{PATH:'/nonexistent'},encoding:'utf8',timeout:5_000});
  assert.equal(r.status,1);
  assert.match(r.stderr,/FAIL: attendance could not confirm local Docker/);
  assert.doesNotMatch(r.stderr,/ENOENT|token|password/);
});
test('attendance exercise is isolated and calls the checked native actor path',()=>{
  const source=readFileSync(runner,'utf8');
  assert.match(source,/care-record-attendance-/);
  assert.match(source,/configureLocalE2E/);
  assert.match(source,/verify no Docker-published ports/);
  assert.match(source,/reserveAttendanceRelay\('db'/);
  assert.match(source,/reserveAttendanceRelay\('kong'/);
  assert.match(source,/scripts\/db\/attendance-native\.mjs/);
  assert.doesNotMatch(source,/test-session-scope-boundary\.mjs/);
  const scenario=readFileSync(new URL('./attendance-native.mjs',import.meta.url),'utf8');
  for(const entry of ['create_organization','create_invitation_authorized','accept_invitation_atomic','signInWithPassword','auth.getUser',
    'save_internal_work_idempotent','review_attendance_internal','read_attendance_recalculation',
    'read_attendance_work','rerun_attendance_calculation','scheduler.observe(true)','scheduler.observe(false)'])
    assert.ok(scenario.includes(entry));
  assert.doesNotMatch(scenario,/create.*attendance_v2|private\.attendance_v2|set_config\(|setup\.rpc/);
  const timer=readFileSync(new URL('./attendance-scheduler-fixture.mjs',import.meta.url),'utf8');
  assert.match(timer,/schedule_attendance_recalculation\.sql/);
  assert.match(timer,/cron\.job_run_details/);
  assert.match(timer,/finally\s*{\s*sql\([^;]+enable trigger attendance_dispatch/);
  assert.doesNotMatch(timer,/set_config\(|request\.jwt|set role|select private\.recalc_process/i);
});

test('launcher custody and cleanup stay exact before seeding',()=>{
  const source=readFileSync(runner,'utf8');
  assert.match(source,/care-record\.attendance-owner/);
  assert.match(source,/'--driver', 'bridge', '--internal'/);
  assert.match(source,/started.Internal!==true/);
  assert.match(source,/CARE_RECORD_ATTENDANCE_NETWORK_ID: networkId/);
  assert.match(source,/CARE_RECORD_ATTENDANCE_RELAY_PID:String\(process.pid\)/);
  assert.match(source,/Endpoint outside owned subnet/);
  assert.match(source,/cwd: workdir \?\? '\/tmp'/);
  assert.match(source,/Scoped resources remain/);
  const scenario=readFileSync(new URL('./attendance-native.mjs',import.meta.url),'utf8');
  for(const guard of ['network.Id===networkId','network.Internal===true','com.supabase.cli.project','Object.keys(networks).length===1','Unexpected native container mount','process.cwd()===workdir'])
    assert.ok(scenario.includes(guard));
});

test('relay target table and bounds are fixed, no general destination input',()=>{
  const relay=readFileSync(new URL('./attendance-loopback-relay.mjs',import.meta.url),'utf8');
  assert.match(relay,/db:5432,kong:8000/);
  for(const guard of ['accepted>=256','active>=8','127.0.0.1','1800','30_000','120_000','resolveOwnedEndpoint(kind)'])assert.ok(relay.includes(guard));
  assert.doesNotMatch(relay,/data.*console\.|console\.log/);
});

test('graceful upstream EOF preserves buffered final payload without selecting a destination',async()=>{
  const {PassThrough,Duplex}=await import('node:stream');
  const {pipeAttendanceSockets}=await import('./attendance-loopback-relay.mjs');
  const output=[];
  const client=new Duplex({read(){},write(chunk,_encoding,callback){output.push(Buffer.from(chunk));setImmediate(callback);}});
  const peer=new PassThrough();
  let failed=0;
  pipeAttendanceSockets(client,peer,()=>{failed++;client.destroy();peer.destroy();},()=>{});
  const payload=Buffer.alloc(131072,0x61);
  const finished=new Promise((resolve,reject)=>{client.once('finish',resolve);client.once('error',reject);});
  peer.end(payload);
  await finished;
  assert.equal(failed,0);
  assert.deepEqual(Buffer.concat(output),payload);
  client.destroy();
});

test('upstream transport error is destructive rather than graceful success',async()=>{
  const {PassThrough}=await import('node:stream');
  const {pipeAttendanceSockets}=await import('./attendance-loopback-relay.mjs');
  const client=new PassThrough(),peer=new PassThrough();
  let failed=false;
  const closed=new Promise(resolve=>client.once('close',resolve));
  pipeAttendanceSockets(client,peer,()=>{failed=true;client.destroy();peer.destroy();},()=>{});
  peer.destroy(new Error('synthetic refusal'));
  await closed;
  assert.equal(failed,true);
});
