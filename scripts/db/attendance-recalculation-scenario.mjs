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

  await exercisePayrollOrder({ sql, session, waitFor, org, web, worker });
}

// Both competing transactions use the real calculation and Web RPCs. Hold
// an existing employee lock at a known point and check who actually waits.
// No sleep is used to infer ordering, and no candidate, receipt or job is seeded.
async function exercisePayrollOrder({ sql, session, waitFor, org, web, worker }) {
  async function compete(first, second, resume, firstResult, secondResult) {
    const key = randomUUID();
    const owner = '455-owner-' + key, queued = '455-wait-' + key;
    const a = session(owner), b = session(queued);
    try {
      a.child.stdin.write(`BEGIN; ${first} SELECT '455_LOCKED';\n`);
      await waitFor(() => a.output().includes('455_LOCKED'), 'first transaction did not take the lock');
      b.child.stdin.end(`BEGIN; ${second} COMMIT;\n`);
      await waitFor(() => sql(`SELECT count(*) FROM pg_stat_activity b JOIN pg_stat_activity a
        ON a.pid=ANY(pg_blocking_pids(b.pid)) WHERE a.application_name='${owner}'
        AND b.application_name='${queued}' AND b.wait_event_type='Lock' AND b.wait_event='advisory';`) === '1',
      'second transaction did not wait on the employee lock');
      a.child.stdin.end(`${resume} COMMIT;\n`);
      assert.deepEqual(await Promise.all([a.done, b.done]), [0, 0], 'both writers commit');
      assert.ok(a.output().split('\n').includes(firstResult), 'first business operation completed');
      assert.ok(b.output().split('\n').includes(secondResult), 'second business operation completed');
    } finally {
      a.child.stdin.end();
      b.child.stdin.end();
      await Promise.all([a.done, b.done]);
    }
  }

  const payee = randomUUID(), day = '2026-12-31', start = '2026-12-01', end = '2027-01-01';
  const officeVersion = sql(`SELECT max(version) FROM private.attendance_office_settings WHERE organization_id='${org}';`);
  const work = (staff, date) => `SELECT public.record_attendance_event('${org}','${staff}','${date}',gen_random_uuid(),
    public.read_attendance_work('${org}','${date}',date '${date}'+1,false,'${staff}')#>>'{staff,0,days,0,pin}',
    false,'{"verb":"submit","kind":"work","start":32400,"end":36000,"reason":"Training"}')->>'status';`;
  const policy = rate => `'{"source":"internal","closingDay":0,"shortMonth":"last","unit":"hour","baseYen":"${rate}",
    "visitYen":null,"internalYen":null,"supplementYen":null,"premiumBasisYen":null,
    "premiumBps":[2500,5000,3500,2500],"leave":"hold","leaveYen":null,"partial":"actual","rounding":"none","items":[]}'`;
  const setup = sql(`BEGIN;
    INSERT INTO public.staffs(id,organization_id,name) VALUES('${payee}','${org}','Synthetic');
    ${web}
    SELECT public.set_attendance_office('${org}',${officeVersion},true,false,true);
    SELECT public.set_attendance_staff('${org}','${payee}',0,0,'${day}',null,null,false,false,false,false);
    SELECT public.set_attendance_work_settings('${org}',gen_random_uuid(),
      public.read_attendance_work_settings('${org}')->>'pin','{"kind":"rule","regime":"ordinary",
      "effectiveFrom":"2026-01-01","weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status';
    ${work(payee, day)}
    SELECT public.close_attendance_period('${org}','${payee}','${day}','${end}',
      public.read_attendance_work('${org}','${day}','${end}',false,'${payee}')#>>'{staff,0,period,pin}',
      gen_random_uuid())->>'status';
    SELECT public.save_payroll_terms('${org}','${payee}',null,null,'${day}',null,${policy(1600)},
      null,gen_random_uuid())->>'status';
    COMMIT;`);
  assert.deepEqual(setup.split('\n').slice(-4), ['applied', 'applied', 'applied', 'recorded']);
  const [contract, terms, id] = sql(`SELECT t.contract_id,t.mandate_id,j.target_id
    FROM private.attendance_v2_statement_terms t JOIN private.attendance_v2_recalc_targets j
    ON (j.organization_id,j.worker_id)=(t.organization_id,t.staff_id)
    WHERE t.organization_id='${org}' AND t.staff_id='${payee}' AND j.employer_id IS NULL
      AND j.effect='payroll' AND j.period_start='${start}' AND j.period_until='${end}';`).split('|');
  for (const value of [contract, terms, id]) assert.match(value, /^[0-9a-f-]{36}$/);
  const scope = `'${org}','${payee}','${contract}','${start}','${end}'`;
  const review = () => {
    const pin = sql(`BEGIN; ${web} SELECT public.read_payroll_target(${scope})->>'pin'; COMMIT;`).split('\n').at(-1);
    assert.match(pin, /^[0-9a-f]{64}$/);
    return `${web} SELECT public.apply_payroll_operation(${scope},'review','${pin}',null,gen_random_uuid())->>'status';`;
  };
  const calculate = `SELECT private.recalc_process('${id}');`;
  const observed = () => sql(`SELECT count(*),count(r.event_id),count(distinct c.evidence_pin)
    FROM private.payroll_candidates c LEFT JOIN private.attendance_v2_statement_events r
      ON r.candidate_id=c.candidate_id AND r.stage='review' WHERE c.contract_id='${contract}';`);
  assert.equal(observed(), '0|0|0');
  // With the old order the worker already owned the unique candidate key
  // here. The review would wait on the same worker it was blocking.
  await compete(`SELECT private.payroll_lock('${org}','${payee}','${contract}');`, calculate,
    `SELECT 1 FROM private.attendance_recalc_progress WHERE target_id='${id}' FOR UPDATE NOWAIT;
     ${review()}`, 'recorded', 'changed');
  assert.equal(observed(), '1|1|1', 'review first reuses a single candidate');

  assert.equal(sql(`BEGIN; ${web}
    SELECT public.save_payroll_terms('${org}','${payee}','${contract}','${terms}','${day}',null,${policy(1700)},
      'Correct rate',gen_random_uuid())->>'status'; COMMIT;`).split('\n').at(-1), 'recorded');
  await compete(calculate, review(), '', 'changed', 'recorded');
  assert.equal(observed(), '2|2|2', 'worker first reuses the amended candidate once');
  assert.equal(sql(`SELECT p.state,p.attempts,(SELECT count(*) FROM private.attendance_v2_recalc_events
      WHERE target_id=p.target_id AND status='failed')
    FROM private.attendance_recalc_progress p WHERE p.target_id='${id}';`), 'current|0|0');

  // The same rule applies before materialising a previously unknown day.
  // A new manual target must not obstruct a source write by the lock holder.
  const fresh = '2026-12-30';
  const lookup = `SELECT count(*) FROM private.attendance_v2_recalc_targets WHERE organization_id='${org}'
    AND worker_id='${worker}' AND effect='time' AND period_start='${fresh}' AND employer_id IS NULL;`;
  assert.equal(sql(lookup), '0');
  await compete(`SELECT private.attendance_lock_period('${org}','${worker}');`,
    `${web} SELECT public.rerun_attendance_calculation('${org}','${worker}','${fresh}','time',gen_random_uuid())
      #>>'{periods,0,workedSeconds}';`, `${web} ${work(worker, fresh)}`, 'applied', '3600');
  assert.equal(sql(lookup), '1');
  console.log('PASS #455: employee lock before candidate and first target, both payroll review orders');
}
