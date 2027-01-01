// #455. No connection or configuration here. The caller must supply two
// independent sessions on its own disposable synthetic database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function exerciseRecalculation({ sql, session }) {
  async function waitFor(condition, message) {
    const deadline = performance.now() + 7000;
    while (!condition()) {
      assert.ok(performance.now() < deadline, message);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  const actor = randomUUID(), org = randomUUID(), other = randomUUID();
  const worker = randomUUID(), neighbor = randomUUID(), outsider = randomUUID();
  const sessionId = randomUUID();
  const web = `SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims',
    '{"sub":"${actor}","role":"authenticated","session_id":"${sessionId}"}',true);`;
  const day = '2026-11-03';
  const save = (staff, start, end) => `SELECT public.save_internal_work_idempotent(
    '${org}','${staff}','${randomUUID()}','Meeting','meeting','${day} ${start}+09','${day} ${end}+09',1,'');`;
  const target = (office, staff) => sql(`SELECT target_id FROM private.attendance_v2_recalc_targets
    WHERE organization_id='${office}' AND worker_id='${staff}' AND period_start='${day}'
      AND employer_id IS NULL AND effect='time';`);
  const processDay = id => `SELECT private.recalc_process('${id}');`;
  const progress = id => JSON.parse(sql(`SELECT json_build_object('generation',generation,'state',state,
    'seconds',worked_seconds,'checked',checked_at) FROM private.attendance_recalc_progress WHERE target_id='${id}';`));
  const events = id => sql(`SELECT count(*) FROM private.attendance_v2_recalc_events WHERE target_id='${id}';`);
  assert.equal(sql(`SELECT current_database()='postgres' AND current_user='postgres'
    AND to_regprocedure('private.recalc_process(uuid,boolean)') IS NOT NULL;`), 't');
  sql(`BEGIN;
    INSERT INTO auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
    VALUES('${actor}','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      '${actor}@example.invalid','x',now(),now(),now());
    INSERT INTO public.profiles(id,name) VALUES('${actor}','Synthetic owner') ON CONFLICT DO NOTHING;
    INSERT INTO public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
    VALUES('${sessionId}','${sessionId}','${actor}',now(),now()+interval '1 hour');
    INSERT INTO public.organizations(id,name) VALUES('${org}','Synthetic #455 A'),('${other}','Synthetic #455 B');
    INSERT INTO public.organization_members(organization_id,user_id,role)
      VALUES('${org}','${actor}','owner'),('${other}','${actor}','owner');
    INSERT INTO public.staffs(id,organization_id,name) VALUES
      ('${worker}','${org}','Synthetic'),('${neighbor}','${org}','Synthetic'),('${outsider}','${other}','Synthetic');
    ${web}
    ${save(worker,'10:00','11:00')}
    ${save(neighbor,'12:00','13:00')}
    SELECT public.save_internal_work_idempotent('${other}','${outsider}','${randomUUID()}',
      'Meeting','meeting','${day} 10:00+09','${day} 11:00+09',1,'');
    COMMIT;`);
  const primary = target(org, worker);
  const second = target(org, neighbor);
  const independent = target(other, outsider);
  for (const id of [primary, second, independent]) assert.match(id, /^[0-9a-f-]{36}$/);

  async function holdWriter(transition, whileBlocked) {
    const tag = randomUUID();
    const writerName = `455-write-${tag}`, workerName = `455-worker-${tag}`;
    const writer = session(writerName), finisher = session(workerName);
    try {
      writer.child.stdin.write(`BEGIN; ${web} ${transition} SELECT '455_WRITER_HELD';\n`);
      await waitFor(() => writer.output().includes('455_WRITER_HELD'), 'source mutation did not reach its commit point');
      finisher.child.stdin.end(processDay(primary) + '\n');
      await waitFor(() => sql(`SELECT count(*) FROM pg_stat_activity b CROSS JOIN pg_stat_activity a
        WHERE b.application_name='${workerName}' AND a.application_name='${writerName}'
         AND b.wait_event_type='Lock' AND a.pid=ANY(pg_blocking_pids(b.pid));`) === '1',
      'worker final check did not wait on the exact source writer');
      whileBlocked();
      writer.child.stdin.end('COMMIT;\n');
      assert.equal(await writer.done, 0, 'writer commit failed');
      assert.equal(await finisher.done, 0, 'worker did not recover');
      assert.equal(finisher.output().trim(), 'stale', 'previous generation must not commit');
    } finally {
      writer.child.stdin.end();
      finisher.child.stdin.end();
      await Promise.all([writer.done, finisher.done]);
    }
  }

  const pending = progress(primary);
  assert.equal(pending.state, 'queued');
  await holdWriter(`SELECT public.review_attendance_internal('${org}','${worker}',(v->>'id')::uuid,'${randomUUID()}',
      v->>'pin','{"verb":"approve","breaks":[]}')
    FROM jsonb_array_elements(public.read_attendance_internal('${org}','${day}',date '${day}'+1,'${worker}')) v;`, () => {
    assert.deepEqual(progress(primary), pending, 'no uncommitted receipt leakage');
    assert.equal(sql(processDay(second)), 'held', 'neighboring employee is independently processable');
    assert.equal(sql(processDay(independent)), 'held', 'unrelated office is independently processable');
  });
  const approved = progress(primary);
  const quiet = progress(second), isolated = progress(independent);
  assert.notEqual(approved.generation, pending.generation);
  assert.equal(approved.state, 'queued');
  assert.equal(events(primary), '0', 'stale worker did not publish an observation');
  assert.equal(sql(processDay(primary)), 'changed');
  assert.equal(progress(primary).seconds, 3600);
  assert.equal(events(primary), '1');
  const beforeRollback = progress(primary);
  sql(`BEGIN; ${web} ${save(worker,'14:00','15:00')} ROLLBACK;`);
  assert.deepEqual(progress(primary), beforeRollback, 'source rollback also rolls back queue changes');
  sql(`BEGIN; ${web} ${save(worker,'14:00','15:00')} COMMIT;`);
  const interrupted = progress(primary);
  await holdWriter(`SELECT public.set_attendance_office('${org}',0,false,true,false);`, () => {
    assert.deepEqual(progress(primary), interrupted);
  });
  assert.equal(sql(processDay(primary)), 'paused');
  assert.equal(events(primary), '1');
  const officeVersion = sql(`SELECT max(version) FROM private.attendance_office_settings WHERE organization_id='${org}';`);
  sql(`BEGIN; ${web} SELECT public.set_attendance_office('${org}',${officeVersion},true,true,false); COMMIT;`);
  assert.equal(sql(processDay(primary)), 'held', 'pending work remains unconfirmed after recovery');
  assert.equal(sql(processDay(primary)), 'idle');
  assert.equal(events(primary), '2');
  assert.deepEqual(progress(second), quiet);
  assert.deepEqual(progress(independent), isolated);
  console.log('PASS #455: actual source approval, stale generation, rollback, stop/resume and independent office progress');
}
