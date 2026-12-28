import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const runner=new URL('./run-attendance-v2-cohort-ci.mjs',import.meta.url);
test('cohort runner rejects non-CI process before calling Docker',()=>{
  const r=spawnSync(process.execPath,[runner.pathname],{env:{PATH:'/nonexistent'},encoding:'utf8',timeout:5_000});
  assert.equal(r.status,1);
  assert.match(r.stderr,/FAIL: V2 cohort could not confirm local Docker/);
  assert.doesNotMatch(r.stderr,/ENOENT|token|password/);
});
test('cohort gate is separate and calls the checked native actor path',()=>{
  const source=readFileSync(runner,'utf8');
  assert.match(source,/care-record-v2-cohort-/);
  assert.match(source,/configureLocalE2E/);
  assert.match(source,/verify no Docker-published ports/);
  assert.match(source,/reserveCohortRelay\('db'/);
  assert.match(source,/reserveCohortRelay\('kong'/);
  assert.match(source,/scripts\/db\/attendance-v2-cohort-gate01\.mjs/);
  assert.doesNotMatch(source,/test-session-scope-boundary\.mjs/);
  const gate=readFileSync(new URL('./attendance-v2-cohort-gate01.mjs',import.meta.url),'utf8');
  for(const entry of ['create_organization','create_invitation_authorized','accept_invitation_atomic','signInWithPassword','auth.getUser'])
    assert.ok(gate.includes(entry));
  assert.doesNotMatch(gate,/create.*attendance_v2|private\.attendance_v2|set_config\(/);
});

test('launcher custody and cleanup stay exact before seeding',()=>{
  const source=readFileSync(runner,'utf8');
  assert.match(source,/care-record\.cohort-owner/);
  assert.match(source,/'--driver', 'bridge', '--internal'/);
  assert.match(source,/started.Internal!==true/);
  assert.match(source,/CARE_RECORD_COHORT_NETWORK_ID: networkId/);
  assert.match(source,/CARE_RECORD_COHORT_RELAY_PID:String\(process.pid\)/);
  assert.match(source,/Endpoint outside owned subnet/);
  assert.match(source,/cwd: workdir \?\? '\/tmp'/);
  assert.match(source,/Scoped resources remain/);
  const gate=readFileSync(new URL('./attendance-v2-cohort-gate01.mjs',import.meta.url),'utf8');
  for(const guard of ['network.Id===networkId','network.Internal===true','com.supabase.cli.project','Object.keys(networks).length===1','Unexpected native container mount','process.cwd()===workdir'])
    assert.ok(gate.includes(guard));
});

test('relay target table and bounds are fixed, no general destination input',()=>{
  const relay=readFileSync(new URL('./cohort-loopback-relay.mjs',import.meta.url),'utf8');
  assert.match(relay,/db:5432,kong:8000/);
  for(const guard of ['accepted>=256','active>=8','127.0.0.1','1500','30_000','120_000','resolveOwnedEndpoint(kind)'])assert.ok(relay.includes(guard));
  assert.doesNotMatch(relay,/data.*console\.|console\.log/);
});
