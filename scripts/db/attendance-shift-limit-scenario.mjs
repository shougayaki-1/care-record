// #300. Exercise real authenticated shift publications in the disposable
// database used by the other attendance concurrency scenarios.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function exerciseShiftLimitConcurrency({ sql, session }) {
  const org = randomUUID(), staff = randomUUID(), member = randomUUID();
  const first = randomUUID(), second = randomUUID(), clients = [randomUUID(), randomUUID()];
  const actors = [first, second, member].map(id => `'${id}'`).join(',');
  const web = actor => `SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claims='{"sub":"${actor}","role":"authenticated","session_id":"${actor}"}';`;
  const transact = (command, actor = first) => sql(`BEGIN; ${web(actor)} ${command} COMMIT;`).split('\n').at(-1);
  const weeks = sql(`SELECT d,d+1 FROM (SELECT date_trunc('week',statement_timestamp()
    AT TIME ZONE 'Asia/Tokyo')::date + 7*n d FROM generate_series(-3,2) n) t ORDER BY d;`)
    .split('\n').map(row => row.split('|'));
  const [[ruleStart], actualHeld, actualWarn, , plannedHeld, plannedWarn] = weeks;
  sql(`BEGIN;
    INSERT INTO auth.users(id,aud,role,email,created_at,updated_at)
      SELECT id,'authenticated','authenticated',id::text||'@example.invalid',now(),now()
      FROM unnest(array[${actors}]::uuid[]) id;
    INSERT INTO public.profiles(id,name)
      SELECT id,'Synthetic #300' FROM unnest(array[${actors}]::uuid[]) id ON CONFLICT DO NOTHING;
    INSERT INTO public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
      SELECT id::text,id::text,id,now(),now()+interval '1 hour' FROM unnest(array[${actors}]::uuid[]) id;
    INSERT INTO public.organizations(id,name) VALUES('${org}','Synthetic #300');
    INSERT INTO public.organization_members(organization_id,user_id,role) VALUES
      ('${org}','${first}','owner'),('${org}','${second}','owner'),('${org}','${member}','member');
    INSERT INTO public.staffs(id,organization_id,user_id,name) VALUES('${staff}','${org}','${member}','Worker');
    INSERT INTO public.clients(id,organization_id,name)
      VALUES('${clients[0]}','${org}','Client A'),('${clients[1]}','${org}','Client B');
    COMMIT;`);
  const service = transact(`SELECT public.create_service_type_atomic(
    p_organization_id=>'${org}',p_name=>'Synthetic #300');`);
  function configure(command) {
    assert.equal(transact(`SELECT public.set_attendance_work_settings('${org}',gen_random_uuid(),
      public.read_attendance_work_settings('${org}')->>'pin','${JSON.stringify(command)}'::jsonb)->>'status';`), 'applied');
  }
  configure({ kind: 'rule', regime: 'ordinary', effectiveFrom: ruleStart,
    weekStart: 1, weeklyHours: 40, premiumStart: 1, holiday: 0 });
  const configureDay = ([effectiveFrom, until], holdExcess) => configure({ kind: 'limit', staffId: staff,
    effectiveFrom, until, cap: 3600, general: false, holdExcess });
  const read = ([day, until], actor) => JSON.parse(transact(`SELECT public.read_attendance_work(
    '${org}','${day}','${until}',${actor === member ? 'true' : `false,'${staff}'`})#>'{staff,0}';`, actor));
  function publish(day, index) {
    const start_at = day + ['T09:00:00+09:00', 'T14:00:00+09:00'][index];
    const end_at = day + ['T14:00:00+09:00', 'T19:00:00+09:00'][index];
    const payload = { client_id: clients[index], title: 'Synthetic shift', status: 'published', start_at, end_at,
      segments: [{ start_at, end_at, service_type_id: service, staffs: [{ staff_id: staff }] }] };
    return `SELECT public.create_shift_with_segments_atomic(
      p_org_id=>'${org}',p_payload=>'${JSON.stringify(payload)}'::jsonb);`;
  }
  async function waitFor(ready) {
    const deadline = Date.now() + 7000;
    while (!ready()) {
      assert.ok(Date.now() < deadline, 'expected an observable shift transaction');
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  }
  async function compete(day, hold) {
    const tag = randomUUID(), left = '300-left-' + tag, right = '300-right-' + tag;
    const a = session(left), b = session(right);
    try {
      a.child.stdin.write(`BEGIN; ${web(first)} ${publish(day, 0)} SELECT '300_OPEN';\n`);
      await waitFor(() => a.output().includes('300_OPEN'));
      // The constraint runs at COMMIT. Capture its exact SQLSTATE so that
      // a deadlock, an authorization failure or another error cannot pass.
      let sqlState = '';
      b.child.stderr.on('data', chunk => { sqlState += chunk; });
      b.child.stdin.end(`\\set VERBOSITY sqlstate
        BEGIN; ${web(second)} ${publish(day, 1)} SELECT '300_INSERTED';
        COMMIT;
      `);
      await waitFor(() => sql(`SELECT count(*) FROM pg_stat_activity a JOIN pg_stat_activity b
        ON a.pid=ANY(pg_blocking_pids(b.pid)) WHERE a.application_name='${left}'
        AND b.application_name='${right}' AND b.wait_event_type='Lock';`) === '1');
      a.child.stdin.end('COMMIT;\n');
      assert.deepEqual(await Promise.all([a.done, b.done]), [0, hold ? 3 : 0]);
      assert.ok(b.output().includes('300_INSERTED'), 'both inserts ran before the deferred check');
      assert.equal(/\bCR300\b/.test(sqlState), hold, 'only an excess may fail on commit');
    } finally {
      a.child.stdin.end();
      b.child.stdin.end();
      await Promise.all([a.done, b.done]);
    }
  }
  for (const hold of [true, false]) {
    const range = hold ? plannedHeld : plannedWarn;
    configureDay(range, hold);
    await compete(range[0], hold);
    assert.equal(transact(`SELECT count(*) FROM public.shifts WHERE organization_id='${org}'
      AND (start_at AT TIME ZONE 'Asia/Tokyo')::date='${range[0]}' AND status='published';`), hold ? '1' : '2');
    for (const actor of [member, first]) {
      const { days: [day], limits: [limit] } = read(range, actor);
      assert.equal(limit.holdExcess, hold);
      assert.deepEqual(limit.alerts, hold ? [] : ['planned_cap']);
      assert.equal(limit.planned, hold ? 18000 : 36000);
      assert.equal(day.plannedSeconds, limit.planned);
      assert.deepEqual(day.plans, [[32400, hold ? 50400 : 68400]]);
      assert.deepEqual(day.scheduleHistory.map(change => change.event), hold ? ['assigned'] : ['assigned', 'assigned'],
        'a rolled-back publication leaves no assignment history');
    }
    console.log(hold ? 'Concurrent shifts: excess held at commit' : 'Concurrent shifts: warning only');
  }
  // Real work must be recorded even when approving it crosses the cap.
  // Reverse the approval order to exercise both sources as the last one.
  for (const hold of [true, false]) {
    const range = hold ? actualHeld : actualWarn, [day, until] = range;
    configureDay(range, hold);
    const visit = transact(`SELECT public.save_report_versioned(
      p_organization_id=>'${org}',p_report_id=>null,p_client_id=>'${clients[0]}',
      p_shift_id=>null,p_segment_id=>null,p_start_at=>'${day} 09:00+09',p_end_at=>'${day} 14:00+09',
      p_status=>'pending',p_values=>'{"note":"Synthetic visit"}',p_expected_version=>0,
      p_idempotency_key=>gen_random_uuid(),p_session_id=>'${first}',
      p_actual_staffs=>'[{"staff_id":"${staff}"}]')->>'recordId';`);
    const internal = transact(`SELECT public.save_internal_work_idempotent(
      '${org}','${staff}',gen_random_uuid(),'Meeting','meeting','${day} 14:00+09','${day} 19:00+09',5,'')->>'id';`);
    const approveVisit = `SELECT public.transition_reports_authorized('${org}',array['${visit}'::uuid],'approve');`;
    const approveInternal = `SELECT public.review_attendance_internal('${org}','${staff}','${internal}',gen_random_uuid(),
      public.read_attendance_internal('${org}','${day}','${until}','${staff}')#>>'{0,pin}',
      '{"verb":"approve","breaks":[]}')->>'status';`;
    if (hold) transact(approveVisit, second);
    assert.equal(transact(approveInternal, second), 'applied');
    if (!hold) transact(approveVisit, second);
    for (const actor of [member, first]) {
      const { days: [fact], limits: [limit] } = read(range, actor);
      assert.equal(fact.status, 'ready');
      assert.equal(fact.visitSeconds, 18000);
      assert.equal(fact.internalSeconds, 18000);
      assert.equal(fact.workedSeconds, 36000);
      assert.equal(limit.actual, 36000);
      assert.equal(limit.holdExcess, hold);
      assert.ok(limit.alerts.includes('cap'), 'actual work over the cap is recorded and visible');
    }
    console.log(`Actual visit + internal hours recorded with hold=${hold}`);
  }
}
