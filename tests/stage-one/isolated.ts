import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { DEFAULT_TEMPLATE } from '../../src/constants/formTemplates';
import { type Assignment, type Mode, type Saved } from './ledger';

// Separate, explicitly enabled Playwright configuration. The dedicated runner must
// supply the disposable project ID, fresh guest socket and local API port together.
// No user grants are minted via the application or by borrowing a browser session.
function isolated() {
  const env = process.env;
  assert.equal(env.APP_ENV, 'test');
  assert.equal(env.E2E_TEST_ENV, 'true');
  assert.equal(env.AI_IMPORT_ENABLED, 'false');
  assert.equal(env.EXTERNAL_INTEGRATIONS_ENABLED, 'false');
  assert.equal(env.NEXT_PUBLIC_SUPABASE_URL, 'http://127.0.0.1:3000/api/e2e-supabase');
  assert.match(env.E2E_SUPABASE_TARGET_URL ?? '', /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/);
  const project = env.MATRIX_PROJECT ?? '';
  assert.match(project, /^care-record-e2e-[0-9a-f]{10}$/);
  const guest = env.DOCKER_HOST ?? '';
  assert.match(guest, /^unix:\/\/(?:\/private)?\/tmp\/[A-Za-z0-9._-]+\/vm\/stageone\/sock\/docker\.sock$/);
  const config = readFileSync(env.MATRIX_WORKDIR + '/supabase/config.toml', 'utf8');
  assert(config.includes('project_id = "' + project + '"'));
  assert.equal(Number(config.match(/\[api\][^[]*?\nport = (\d+)/)?.[1]), Number(new URL(env.E2E_SUPABASE_TARGET_URL!).port));
  return { project, guest };
}

function query<T>(source: string, params: Record<string, string>, seed = false): T {
  const { project, guest } = isolated();
  const args = ['exec', '-i', 'supabase_db_' + project, 'psql', '-U', 'postgres', '-d', 'postgres',
    '-X', '-qAt', '--set=ON_ERROR_STOP=1'];
  for (const [key, value] of Object.entries(params)) args.push('-v', key + '=' + value);
  const result = execFileSync('docker', args, {
    env: { NODE_ENV: 'test', PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_HOST: guest },
    input: (seed ? 'begin;' : 'begin read only;') + '\n' + source + '\n' + (seed ? 'commit;' : 'rollback;'),
    encoding: 'utf8', timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'],
  });
  return JSON.parse(result.trim()) as T;
}

const scopeSql = `
  select o.id office, m.id membership, m.user_id author, s.id worker, c.id client, a.user_id reviewer
    from public.organizations o
    join public.organization_members a on a.organization_id=o.id and a.role='owner'
    join public.organization_members m on m.organization_id=o.id and m.user_id<>a.user_id
    join public.staffs s on s.organization_id=o.id and s.user_id=m.user_id and s.archived_at is null and s.deleted_at is null
    join public.clients c on c.organization_id=o.id
    where o.name=:'organization' and s.name=:'employee' and c.name=:'beneficiary'
`;
const receipts = `(select count(*) from private.attendance_v2_actual_change_receipts where organization_id=x.office)
  +(select count(*) from private.attendance_v2_dependency_receipts where organization_id=x.office)
  +(select count(*) from private.attendance_v2_ordinary_payroll_setup_receipts where organization_id=x.office)
  +(select count(*) from private.attendance_v2_visit_source_changes where organization_id=x.office)`;

type Gate = { mode: string; generation: number; grant: number; receipts: number };
export function prepare(organization: string, employee: string, beneficiary: string, mode: Mode) {
  assert.match(organization, /^Org [a-f0-9]{8}$/);
  assert.match(employee, /^User [a-f0-9]{8}$/);
  assert.equal(beneficiary, '第一段階 合成利用者');
  const dbMode = mode === 'stopped' ? 'normal-stop' : mode;
  assert(['off', 'comparison', 'normal-stop'].includes(dbMode));
  const params = { organization, employee, beneficiary, dbMode };
  // Use the fixture setup from attendance_v2_scoped_setting_versions.test.sql.
  // Only a new two-person synthetic organization with no visits is eligible.
  const { scope, template } = query<{ scope: Assignment; template: unknown }>(`
    with x as (${scopeSql})
    select jsonb_build_object('scope',to_jsonb(x)-'membership','template',f.schema)
      from x left join public.form_templates f on f.client_id=x.client
      where (select count(*) from public.organization_members where organization_id=x.office)=2
        and not exists(select 1 from public.reports where client_id=x.client)
        and not exists(select 1 from private.attendance_v2_office_controls where organization_id=x.office);
  `, params);
  if (template !== null) assert.deepEqual(template, DEFAULT_TEMPLATE);
  const created = query<number>(`
    with x as (${scopeSql}), control as (
      insert into private.attendance_v2_office_controls(organization_id,mode)
        select office,:'dbMode' from x where office=:'office'::uuid and author=:'author'::uuid
          and worker=:'worker'::uuid and client=:'client'::uuid and reviewer=:'reviewer'::uuid
          and not exists(select 1 from public.reports where client_id=x.client)
        returning organization_id
    ), granted as (
      insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id)
        select x.office,x.author,x.membership,x.worker from x join control on organization_id=x.office
        returning grant_version
    ) select count(*) from granted;
  `, { ...params, ...scope }, true);
  assert.equal(created, 1);
  function inspect() {
    const item = query<Gate>(`
      with x as (${scopeSql}) select jsonb_build_object(
        'mode',m.mode,'generation',m.state_version,'grant',g.grant_version,'receipts',${receipts})
        from x join private.attendance_v2_office_controls m on m.organization_id=x.office
        join private.attendance_v2_self_read_grants g on
          (g.organization_id,g.actor_id,g.membership_id,g.staff_id)=(x.office,x.author,x.membership,x.worker)
        where x.office=:'office'::uuid and x.author=:'author'::uuid and x.worker=:'worker'::uuid
          and x.client=:'client'::uuid and x.reviewer=:'reviewer'::uuid and g.revoked_at is null;
    `, { ...params, ...scope });
    assert(item.mode === dbMode && item.generation > 0 && item.grant > 0);
    return item;
  }
  // A fresh read joins the stored V1 version, its submitter/session audit,
  // assigned staff and actual values, independent of the toast in the browser.
  function saved(approved: boolean, draft: boolean) {
    return query<Saved[]>(`
      with x as (${scopeSql}) select coalesce(jsonb_agg(jsonb_build_object(
        'day',to_char(r.start_at at time zone 'Asia/Tokyo','YYYY-MM-DD'),
        'start',to_char(r.start_at at time zone 'Asia/Tokyo','HH24:MI'),
        'end',to_char(r.end_at at time zone 'Asia/Tokyo','HH24:MI'),
        'seconds',extract(epoch from r.end_at-r.start_at),
        'service',(v.data->>'service_time')::numeric,'travel',(v.data->>'travel_time')::numeric,
        'record',r.id,'revision',rev.id,'confirmed',r.status='approved'
      ) order by r.start_at),'[]'::jsonb)
      from x join public.reports r on r.client_id=x.client and r.helper_id=x.author
      join public.report_values v on v.report_id=r.id
      join public.record_versions rev on rev.resource_type='report' and rev.organization_id=x.office
        and rev.resource_id=r.id and rev.version_number=:'revision'::int and rev.actor_id=x.author and rev.session_id is not null
      join public.audit_events a on a.organization_id=x.office and a.actor_id=x.author
        and a.action_type=:'operation' and a.resource_id=r.id::text and a.outcome='success'
        and a.session_id=rev.session_id and a.details->>'newStatus'='pending'
      where x.office=:'office'::uuid and x.author=:'author'::uuid and x.worker=:'worker'::uuid
        and x.client=:'client'::uuid and x.reviewer=:'reviewer'::uuid and r.deleted_at is null
        and (v.data->>'travel_cost_yen')::int=0
        and (:'revision'::int=1 or exists(
          select 1 from public.record_versions first_revision
            join public.audit_events draft on draft.resource_id=r.id::text and draft.organization_id=x.office
              and draft.actor_id=x.author and draft.action_type='report.create' and draft.outcome='success'
              and draft.session_id=first_revision.session_id and draft.details->>'newStatus'='draft'
          where first_revision.resource_id=r.id and first_revision.organization_id=x.office
            and first_revision.actor_id=x.author and first_revision.resource_type='report' and first_revision.version_number=1))
        and (select array_agg(staff_id) from public.report_actual_staffs where report_id=r.id)=array[x.worker]
        and case when :'approved'::boolean then
          r.status='approved' and r.approved_by=x.reviewer and r.approved_at is not null
          and exists(select 1 from public.audit_events e where e.organization_id=x.office
            and e.actor_id=x.reviewer and e.action_type='report.bulk_approve' and e.outcome='success'
            and e.details->'reportIds' ? r.id::text)
          else r.status='pending' and r.current_version=rev.version_number and r.current_revision_id=rev.id end;
    `, { ...params, ...scope, approved: String(approved), revision: draft ? '2' : '1',
      operation: draft ? 'report.pending' : 'report.create' });
  }
  return { scope, inspect, saved };
}

// #455 comparison receipt targets only. These do not manufacture a seal,
// business approval or formal result. Separate enrollment from the 18 cells.
export function delayedComparison(scope: Assignment, first: string, last: string) {
  const params = { ...scope, employer: randomUUID(), workplace: randomUUID(), first, last };
  type State = { status: string; attempt: number; lease?: string };
  const jobs = ['time', 'payroll'].map(effect => {
    const target = query<string>(`
      select to_jsonb(private.attendance_v2_recalc_register(:'office',:'employer',:'workplace',:'worker',
        'payroll-period',:'first'::date,:'last'::date+1,:'first'::date,:'last'::date+1,:'effect'))
        where exists(select 1 from private.attendance_v2_office_controls c
          where c.organization_id=:'office' and c.mode='comparison');
    `, { ...params, effect }, true);
    function step(action: 'claim' | 'failed' | 'inspect' | 'observed', lease = '') {
      if (action === 'inspect') return query<State>(`
        select jsonb_build_object('status',e.status,'attempt',e.attempt)
          from private.attendance_v2_recalc_targets t join private.attendance_v2_recalc_events e using(target_id)
          where t.target_id=:'target' and t.organization_id=:'office' and t.worker_id=:'worker'
            and t.employer_id=:'employer' and t.office_id=:'workplace' and t.effect=:'effect'
          order by e.revision desc limit 1;
      `, { ...params, target, effect });
      return query<State>(`
        select private.attendance_v2_recalc_step(:'target',:'action',nullif(:'lease','')::uuid,null,
          case :'action' when 'claim' then 900000 when 'failed' then 1 end)
        from private.attendance_v2_recalc_targets t where t.target_id=:'target' and t.case_id is null
          and t.organization_id=:'office' and t.worker_id=:'worker' and t.employer_id=:'employer'
          and t.office_id=:'workplace' and t.effect=:'effect';
      `, { ...params, effect, target, action, lease }, true);
    }
    const job = step('claim');
    assert(job.status === 'claimed' && job.attempt === 1 && job.lease);
    if (effect === 'payroll') assert.equal(step('failed', job.lease).status, 'failed');
    return { step, job };
  });
  function pending() {
    assert.equal(jobs[0].step('inspect').status, 'running');
    assert.equal(jobs[1].step('inspect').status, 'failed');
  }
  function recover() {
    pending();
    const retry = jobs[1].step('claim');
    assert(retry.lease && retry.status === 'claimed' && retry.attempt === 2);
    assert.equal(jobs[0].step('observed', jobs[0].job.lease).status, 'observed');
    assert.equal(jobs[1].step('observed', retry.lease).status, 'observed');
    return { interrupted: 1, failed: 1, retries: 1, observed: 2 };
  }
  return { pending, recover };
}
