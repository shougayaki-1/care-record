// #301. Run with the existing disposable two-session driver. No database
// configuration and no administrative route in the application.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function exercisePayrollConcurrency({ sql, session }) {
  const owner = randomUUID(), reader = randomUUID(), org = randomUUID();
  const employee = randomUUID(), neighbor = randomUUID(), employer = randomUUID();
  const person = randomUUID(), worker = randomUUID(), job = randomUUID();
  const day = '2026-12-31', from = '2026-12-01', until = '2027-01-01';
  const web = (id = owner) => `SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated","session_id":"${id}"}',true);`;
  const transact = (command, actor) => sql(`BEGIN; ${web(actor)} ${command} COMMIT;`).split('\n').at(-1);
  const createSalary = staff => `
    SELECT public.set_attendance_staff('${org}','${staff}',0,0,'${day}',null,null,false,false,false,false);
    SELECT public.record_attendance_event('${org}','${staff}','${day}',gen_random_uuid(),
      public.read_attendance_work('${org}','${day}','${until}',false,'${staff}')#>>'{staff,0,days,0,pin}',
      false,'{"verb":"submit","kind":"work","start":32400,"end":36000,"reason":"Meeting"}')->>'status';
    SELECT public.close_attendance_period('${org}','${staff}','${day}','${until}',
      public.read_attendance_work('${org}','${day}','${until}',false,'${staff}')#>>'{staff,0,period,pin}',
      gen_random_uuid())->>'status';
    SELECT public.save_payroll_terms('${org}','${staff}',null,null,'${day}',null,
      '{"source":"internal","closingDay":0,"shortMonth":"last","unit":"hour","baseYen":"1600",
        "visitYen":null,"internalYen":null,"supplementYen":null,"premiumBasisYen":null,
        "premiumBps":[2500,5000,3500,2500],"leave":"hold","leaveYen":null,
        "partial":"actual","rounding":"none","items":[]}',null,gen_random_uuid())->>'status';`;
  sql(`BEGIN;
    INSERT INTO auth.users(id,aud,role,email,created_at,updated_at)
      SELECT id,'authenticated','authenticated',id::text||'@example.invalid',now(),now()
      FROM unnest(array['${owner}','${reader}']::uuid[]) id;
    INSERT INTO public.profiles(id,name) VALUES('${owner}','Manager'),('${reader}','Payee') ON CONFLICT DO NOTHING;
    INSERT INTO public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
      SELECT id::text,id::text,id,now(),now()+interval '1 hour' FROM unnest(array['${owner}','${reader}']::uuid[]) id;
    INSERT INTO public.organizations(id,name) VALUES('${org}','Synthetic #301');
    INSERT INTO public.organization_members(organization_id,user_id,role)
      VALUES('${org}','${owner}','owner'),('${org}','${reader}','member');
    INSERT INTO public.staffs(id,organization_id,user_id,name) VALUES
      ('${employee}','${org}','${reader}','Synthetic A'),('${neighbor}','${org}','${owner}','Synthetic B');
    INSERT INTO private.attendance_v2_identity_employers VALUES('${employer}',now(),now(),'${owner}',gen_random_uuid());
    INSERT INTO private.attendance_v2_identity_people VALUES('${person}',now(),now(),'${owner}',gen_random_uuid());
    INSERT INTO private.attendance_v2_identity_staff VALUES('${worker}','${employer}','${person}',now(),now(),'${owner}',gen_random_uuid());
    INSERT INTO private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
      legacy_staff_id,employment_contract_id,state,effective_from,registered_at,approved_at,approved_by,approval_basis_id)
    SELECT kind,id,'${employer}',CASE WHEN kind<>'employer' THEN '${worker}'::uuid END,
      CASE WHEN kind='assignment' THEN '${org}'::uuid END, CASE WHEN kind='assignment' THEN '${employee}'::uuid END,
      CASE WHEN kind='assignment' THEN '${job}'::uuid END,'approved','${day}',now(),now(),'${owner}',gen_random_uuid()
      FROM (VALUES('employer','${employer}'::uuid),('staff','${worker}'),('employment','${job}'),('assignment',gen_random_uuid())) v(kind,id);
    ${web()}
    SELECT public.set_attendance_office('${org}',0,true,false,true);
    SELECT public.set_attendance_work_settings('${org}',gen_random_uuid(),
      public.read_attendance_work_settings('${org}')->>'pin','{"kind":"rule","regime":"ordinary",
      "effectiveFrom":"2026-01-01","weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}');
    ${createSalary(employee)}
    ${createSalary(neighbor)}
    COMMIT;`);

  const scope = staff => {
    const contract = sql(`SELECT contract_id FROM private.attendance_v2_statement_terms
      WHERE (organization_id,staff_id)=('${org}','${staff}');`);
    assert.match(contract, /^[0-9a-f-]{36}$/);
    return `'${org}','${staff}','${contract}','${from}','${until}'`;
  };
  const target = scope(employee), other = scope(neighbor);
  const card = key => JSON.parse(transact(`SELECT public.read_payroll_target(${key});`));
  const action = (stage, key = target) => {
    const { pin, history } = card(key);
    assert.match(pin, /^[a-f0-9]{64}$/);
    const prior = history[0] ? `'${history[0].id}'` : 'null';
    return `SELECT public.apply_payroll_operation(${key},'${stage}','${pin}',${prior},gen_random_uuid())->>'status';`;
  };
  const archive = `UPDATE public.staffs SET archived_at=clock_timestamp() WHERE id='${employee}' RETURNING 'archived';`;
  const restore = () => assert.equal(transact(`UPDATE public.staffs SET archived_at=null
    WHERE id='${employee}' RETURNING 'restored';`), 'restored');
  const rosterRow = `SELECT 1 FROM public.staffs WHERE id='${employee}' FOR UPDATE;`;

  async function waitFor(ready) {
    const deadline = Date.now() + 7000;
    while (!ready()) {
      assert.ok(Date.now() < deadline, 'expected an observable blocking transaction');
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  }

  // Stop the writer immediately after acquiring the same tuple its
  // UPDATE locks, before its row trigger requests the period lock.
  async function compete(first, second, resume, expected) {
    const tag = randomUUID(), left = '301-left-' + tag, right = '301-right-' + tag;
    const a = session(left), b = session(right);
    try {
      a.child.stdin.write(`BEGIN; ${first} SELECT '301_LOCKED';\n`);
      await waitFor(() => a.output().includes('301_LOCKED'));
      b.child.stdin.end(`BEGIN; ${second} COMMIT;\n`);
      await waitFor(() => sql(`SELECT count(*) FROM pg_stat_activity a JOIN pg_stat_activity b
        ON a.pid=ANY(pg_blocking_pids(b.pid)) WHERE a.application_name='${left}'
        AND b.application_name='${right}' AND b.wait_event_type='Lock';`) === '1');
      a.child.stdin.end(`${resume} COMMIT;\n`);
      assert.deepEqual(await Promise.all([a.done, b.done]), [0, 0], 'both operations finish without a deadlock');
      assert.deepEqual([a, b].map(x => x.output().trim().split('\n').filter(line => line !== '301_LOCKED').at(-1)), expected);
    } finally {
      a.child.stdin.end();
      b.child.stdin.end();
      await Promise.all([a.done, b.done]);
    }
  }

  assert.equal(card(target).state, 'candidate');
  assert.equal(transact(action('review', other)), 'recorded');
  await compete(rosterRow, web() + action('review'), web() + action('finalize', other) + archive, ['archived', 'held']);
  assert.equal(card(other).state, 'finalized', 'another payee can finalize independently');
  assert.equal(card(target).state, 'held');
  restore();
  assert.equal(card(target).state, 'candidate');
  assert.equal(transact(action('review')), 'recorded');

  const incident = randomUUID();
  const change = (state, prior) => `INSERT INTO private.attendance_v2_identity_incidents(incident_id,
    employer_id,staff_id,impact_from,state,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
    VALUES('${incident}','${employer}','${worker}','${day}','${state}',now(),now(),'${owner}',
      gen_random_uuid(),${prior}) RETURNING state;`;
  await compete(`SELECT 1 FROM private.attendance_v2_identity_employers WHERE employer_id='${employer}' FOR NO KEY UPDATE;`,
    web() + action('finalize'), change('blocked', 'null'), ['blocked', 'held']);
  assert.equal(card(target).history.length, 0, 'no adoption of a quarantined candidate');
  sql(change('cleared', `(SELECT version FROM private.attendance_v2_identity_incidents WHERE incident_id='${incident}')`));
  assert.equal(card(target).state, 'reviewed');
  await compete(web() + action('finalize'), web() + archive, '', ['recorded', 'archived']);
  restore();
  assert.equal(card(target).state, 'finalized');
  await compete(rosterRow, web() + action('release'), web() + archive, ['archived', 'held']);
  restore();
  const mine = () => JSON.parse(transact(`SELECT public.read_payroll_statements('${org}','${from}',false);`, reader));
  assert.equal(mine().length, 0, 'the blocked release wrote no event');
  assert.equal(transact(action('release')), 'recorded');
  assert.equal(card(target).state, 'published');
  assert.deepEqual(mine().map(s => s.detail.gross), [1600], 'exactly one amount is delivered to the original payee');
  console.log('PASS #301: concurrent archive, identity quarantine, independent finalization and authorized readback');
}
