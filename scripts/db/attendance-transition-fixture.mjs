// Synthetic, disposable database only. Replay the #825 multirate payroll
// contract, preserving the real issue, publication and revision operations.
// This module has no database connection and never emits fixture contents.
import { readFileSync } from 'node:fs';

function leaveSettings() {
  // Reuse only the identity and grant helpers. Never prepare a workflow case.
  const identity = readFileSync('scripts/testing/attendance-v2-request.psql', 'utf8').split('select gen_random_uuid() as source_id');
  const grants = readFileSync('scripts/testing/attendance-v2-multi-office.psql', 'utf8');
  const signIn = grants.match(/create function pg_temp\.sign_in\([^]*?\n\$\$;/u);
  const issue = grants.match(/create function pg_temp\.issue\([^]*?\nend \$\$;/u);
  if (identity.length !== 2 || !signIn || !issue) throw new Error('Synthetic identity helper changed');
  return [identity[0], signIn[0], issue[0], readFileSync('scripts/testing/leave-settings-299.psql', 'utf8')].join('\n');
}

// Same independently reviewed worker and calendar rule as the leave path.
// Set up the payroll binding through #231's confirmation and registration
// RPCs. Do not create a closing, a calculation or a statement here.
function payrollSettings() {
  const source = leaveSettings();
  const payroll = source.indexOf('insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,employment_contract_id,');
  const bindings = source.indexOf('insert into private.attendance_v2_privilege_bindings', payroll);
  const shifts = source.indexOf('insert into public.clients', bindings);
  const contract = readFileSync('scripts/testing/contract-period-455.psql', 'utf8').split('insert into private.attendance_v2_statement_terms');
  if (payroll < 0 || bindings < 0 || shifts < 0 || contract.length !== 2) throw new Error('Synthetic payroll prerequisites changed');
  const identity = source.slice(0, payroll)
    .replace('create function pg_temp.k(n int)', String.raw`\if :{?operator_org}
update fixture_keys set id=(select m.user_id from public.organizations o join public.organization_members m
 on m.organization_id=o.id and m.role='owner' where o.name=:'operator_org') where i=12;
\endif
create function pg_temp.k(n int)`)
    .replace('pg_temp.k(110+j)', 'pg_temp.k(case when op is null then 251 else 110+j end)');
  const rules = source.slice(bindings, shifts)
    .replace("'from',pg_temp.today(),'until',pg_temp.today()+7", "'from',pg_temp.today()-89,'until',pg_temp.today()+19")
    .replaceAll('pg_temp.today(),pg_temp.today()+7', 'pg_temp.today()-89,pg_temp.today()+19');
  return [identity, rules, readFileSync('scripts/testing/statement-actors-301.psql', 'utf8'),
    readFileSync('scripts/testing/setup-payroll-292.psql', 'utf8'), contract[0]].join('\n');
}

const statementSql = (part) => readFileSync('scripts/testing/statement-' + part + '-301.psql','utf8');

function statementMonthSql() {
  // Pick the latest month with at least six subsequent days for the
  // adjoining week. Use the exact registered rate source for this contract.
  let source = payrollSettings()
    .replaceAll("(pg_temp.today()-interval '1 month')", "(date_trunc('month',(pg_temp.today()-6)::timestamp)-interval '1 month')");
  let material = statementSql('value');
  {
    const master = source.indexOf('insert into private.attendance_v2_payroll_item_master_offers');
    const start = source.indexOf("jsonb_build_array(jsonb_build_object('itemId'", master);
    const end = source.indexOf(",\n '{\"amountBasisId\"", start);
    const packet = material.indexOf('with packet as (');
    if (master < 0 || start < 0 || end < 0 || packet < 0) throw new Error('Payroll source fixture changed');
    source = source.slice(0, start) + statementSql('items') + source.slice(end);
    material = material.slice(0, packet) + statementSql('multirate');
  }
  return [source, statementSql('policy'), statementSql('month'), material].join('\n');
}

// All three identities are independent. Only use literals from this module.
function syntheticOffice(email, name) {
  return String.raw`begin;
select gen_random_uuid() as office, gen_random_uuid() as operator \gset
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
 values(:'operator','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 '${email}','fixture-only',now(),now(),now());
insert into public.organizations(id,name) values(:'office','${name}');
insert into public.organization_members(organization_id,user_id,role) values(:'office',:'operator','owner');
insert into public.profiles(id,name,last_organization_id) values(:'operator','Synthetic worker',:'office')
 on conflict(id) do update set last_organization_id=excluded.last_organization_id;`;
}

// The identity helpers have overlapping pg_temp names. Each history is
// created in its own session, on the same dedicated database as payroll.
export function readerFixtures() {
  return [
    [
      syntheticOffice('reader-311-leave@example.invalid', 'Synthetic reader test'),
      leaveSettings(),
      readFileSync('scripts/testing/attendance-leave-history-311.psql', 'utf8'),
    ].join('\n'),
    [
      syntheticOffice('reader-311-multi@example.invalid', 'Synthetic reader test'),
      readFileSync('scripts/testing/attendance-v2-multi-office.psql', 'utf8'),
      readFileSync('scripts/testing/attendance-multi-office-history-311.psql', 'utf8'),
    ].join('\n'),
  ];
}

// Stop at the successful reissue. #825 separately tests withdrawing the
// chain, which would intentionally hide the historical published salary.
export function beforeTransition() {
  const chain = statementSql('chain').split(' -- A withdrawn intermediate');
  if (chain.length !== 2) throw new Error('Review the signed correction fixture');
  return [
    syntheticOffice('attendance-upgrade@example.invalid', 'Attendance transition fixture'),
    statementMonthSql(), chain[0],
    String.raw` return diff;
end$$;
select pg_temp.test_chain(:'ticket') as difference \gset
create schema attendance_transition_test;
revoke all on schema attendance_transition_test from public,anon,authenticated,service_role,mcp_import;
create table attendance_transition_test.expected as
select pg_temp.k(1) org, pg_temp.k(15) actor, pg_temp.k(35) staff, pg_temp.k(415) sid,
  :'difference'::integer difference,
  (select jsonb_agg(to_jsonb(d) order by d.created_at,d.statement_id)
     from private.attendance_v2_statements d where d.organization_id=pg_temp.k(1)) statements,
  (select jsonb_agg(to_jsonb(e) order by e.recorded_at,e.event_id)
     from private.attendance_v2_statement_events e join private.attendance_v2_statements d using(statement_id)
     where d.organization_id=pg_temp.k(1)) events,
  (select jsonb_agg(to_jsonb(a) order by a.event_id) from public.audit_events a where a.organization_id=pg_temp.k(1)) audit;
do $$
declare e attendance_transition_test.expected;
begin
  select * into strict e from attendance_transition_test.expected;
  if e.difference is distinct from 400 or jsonb_array_length(e.statements) is distinct from 2
    or (select count(*) from jsonb_array_elements(e.events) x where x->>'stage'='issue')<>2
    or (select count(*) from jsonb_array_elements(e.events) x where x->>'stage'='release')<>2
    or e.audit is null then raise exception 'Incomplete previous payroll history'; end if;
end$$;
commit;`,
  ].join('\n');
}

export function afterTransition() {
  return String.raw`begin;
select org, actor, staff, sid, statements#>>'{0,contract_id}' as contract,
 statements#>>'{0,period_start}' as start_day, statements#>>'{0,period_end}' as end_day
 from attendance_transition_test.expected \gset
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',:'actor','role','authenticated','session_id',:'sid')::text,true) as claims \gset
select public.read_payroll_statements(:'org',null,false) as own_history \gset
select public.read_payroll_target(:'org',:'staff',:'contract',:'start_day',:'end_day')->'history' as office_history \gset
-- The signed-in worker and manager reread the original confirmed shift (#294).
select set_config('fixture.plan_own',(
   public.read_attendance_work(:'org',:'start_day',:'start_day'::date+1,true,:'staff')
      #>'{staff,0,days,0,confirmedPlans}')::text,true) as plan_own,
 set_config('fixture.plan_office',(
   public.read_attendance_work(:'org',:'start_day',:'start_day'::date+1,false,:'staff')
      #>'{staff,0,days,0,confirmedPlans}')::text,true) as plan_office \gset
reset role;
do $plan$
declare expected_shift jsonb;
begin
 select jsonb_build_array(jsonb_build_object('version',v.version,'at',v.confirmed_at,'kind','scheduled',
   'intervals','[[32400,61200]]'::jsonb)) into strict expected_shift
 from attendance_transition_test.expected e
 join private.attendance_v2_schedule_proposals p on p.organization_id=e.org
    and p.work_date=(e.statements#>>'{0,period_start}')::date
 join private.attendance_v2_schedule_versions v using(proposal_id);
 if current_setting('fixture.plan_own',true)::jsonb is distinct from expected_shift
   or current_setting('fixture.plan_office',true)::jsonb is distinct from expected_shift
 then raise exception 'Confirmed schedule must reopen for the same worker and authorized manager';end if;
end $plan$;
set local role authenticated;

select s->'known' as approved_history from jsonb_array_elements(public.read_payroll_terms(:'org')->'staff') s
 where (s->>'staffId')::uuid=:'staff'::uuid \gset
select set_config('fixture.approved_history',:'approved_history',true) as known \gset
reset role;
do $approved$
declare
  e attendance_transition_test.expected;
  t jsonb:=current_setting('fixture.approved_history')::jsonb;
begin
  select * into strict e from attendance_transition_test.expected;
  if t is distinct from jsonb_build_array(jsonb_build_object(
     'source','internal','from',e.statements#>>'{0,period_start}','until',e.statements#>>'{0,period_end}',
     'unit','month','baseYen',null,'closingDay',0,'premiumBasisYen','1500','covered',true))
  then raise exception 'Preserve the monthly mandate, never propose a verification-only rate or an already settled period';end if;
end $approved$;
select set_config('fixture.history',:'own_history',true) as h,
       set_config('fixture.office_history',:'office_history',true) as a \gset
do $$
declare
 e attendance_transition_test.expected;
 own_history jsonb:=current_setting('fixture.history')::jsonb;
 office_history jsonb:=current_setting('fixture.office_history')::jsonb;
begin
 select * into strict e from attendance_transition_test.expected;
 if jsonb_array_length(own_history) is distinct from 2 or jsonb_array_length(office_history) is distinct from 2
    or office_history#>>'{0,id}' is distinct from e.statements#>>'{1,statement_id}'
    or office_history#>>'{1,id}' is distinct from e.statements#>>'{0,statement_id}'
    or office_history#>'{0,detail}' is distinct from e.statements#>'{1,snapshot,detail}'
    or office_history#>'{1,detail}' is distinct from e.statements#>'{0,snapshot,detail}'
    or (office_history#>>'{0,difference}')::int is distinct from e.difference
    or own_history#>>'{0,id}' is distinct from e.statements#>>'{1,statement_id}'
    or own_history#>>'{1,id}' is distinct from e.statements#>>'{0,statement_id}'
    or own_history#>'{0,detail}' is distinct from e.statements#>'{1,snapshot,detail}'
    or own_history#>'{1,detail}' is distinct from e.statements#>'{0,snapshot,detail}'
    or (own_history#>>'{0,difference}')::int is distinct from e.difference then
      raise exception 'Current recipient and manager must retain both editions and the difference'; end if;
 if (select jsonb_agg(to_jsonb(d) order by d.created_at,d.statement_id) @> e.statements
     and count(*)=jsonb_array_length(e.statements)
     from private.attendance_v2_statements d where d.organization_id=e.org) is not true
   or (select jsonb_agg(to_jsonb(x) order by x.recorded_at,x.event_id) @> e.events
     and count(*)=jsonb_array_length(e.events)
     from private.attendance_v2_statement_events x join private.attendance_v2_statements d using(statement_id)
     where d.organization_id=e.org) is not true
   or (select jsonb_agg(to_jsonb(a) order by a.event_id) @> e.audit from public.audit_events a where a.organization_id=e.org) is not true
 then raise exception 'Release modified existing evidence or reissued an output'; end if;
end$$;
-- Only a retrieve is allowed, not a second issue of either edition.
select e0.statement_id as original_statement, e0.event_id as original_issue,
 f0.event_id as original_record, e0.output_pin as original_pin
 from attendance_transition_test.expected e
 join private.attendance_v2_statement_events e0 on e0.statement_id=(e.statements#>>'{0,statement_id}')::uuid and e0.stage='issue'
 join private.attendance_v2_statement_events f0 on f0.statement_id=e0.statement_id and f0.stage='finalize' \gset
set local role authenticated;
select public.download_payroll_statement(:'org',:'staff',:'original_statement',false,:'original_issue',gen_random_uuid()) as original_export \gset
reset role;
select set_config('fixture.old_document_matches',coalesce(
   (:'original_export'::jsonb->>'status'='download'
     and :'original_export'::jsonb->>'recordId'=:'original_record'
     and :'original_export'::jsonb->>'outputPin'=:'original_pin')::text,'false'),true) as checked \gset
do $csv$
begin
  if current_setting('fixture.old_document_matches')<>'true' or (
     select count(*) from attendance_transition_test.expected e
     join private.attendance_v2_statements d on d.organization_id=e.org
     join private.attendance_v2_statement_events x using(statement_id)
     where x.stage='issue')<>2 then
    raise exception 'The historical CSV must retain its original record and its digest';end if;
end $csv$;

-- Stopping an old recipient's disclosure must take effect immediately.
-- Reopening the office after the stop cannot revive either old edition.
savepoint old_visibility;
insert into private.attendance_v2_own_payroll_visibility(organization_id,basis_id,enabled)
 values(:'org',gen_random_uuid(),false);
set local role authenticated;
select set_config('fixture.after_stop',public.read_payroll_statements(:'org',null,false)::text,true) as stopped \gset
reset role;
insert into private.attendance_v2_own_payroll_visibility(organization_id,basis_id,enabled)
 values(:'org',gen_random_uuid(),true);
set local role authenticated;
select set_config('fixture.after_restart',public.read_payroll_statements(:'org',null,false)::text,true) as resumed \gset
reset role;
do $visibility$
begin
 if current_setting('fixture.after_stop')::jsonb is distinct from '[]'::jsonb
   or current_setting('fixture.after_restart')::jsonb is distinct from '[]'::jsonb then
   raise exception 'Stopped historical disclosure reopened'; end if;
end $visibility$;
rollback to old_visibility;
update private.attendance_v2_self_read_grants set revoked_at=clock_timestamp()
 where organization_id=:'org' and staff_id=:'staff' and actor_id=:'actor' and revoked_at is null;
set local role authenticated;
select set_config('fixture.after_revocation',public.read_payroll_statements(:'org',null,false)::text,true) as revoked \gset
select set_config('fixture.manager_after_revocation',(public.read_payroll_target(:'org',:'staff',:'contract',:'start_day',:'end_day')->'history')::text,true) as managed \gset
reset role;
do $revoked$
begin
 if current_setting('fixture.after_revocation')::jsonb is distinct from '[]'::jsonb
   or jsonb_array_length(current_setting('fixture.manager_after_revocation')::jsonb) is distinct from 2 then
   raise exception 'Recipient revocation must preserve authorized manager history'; end if;
end $revoked$;
rollback;`;
}
