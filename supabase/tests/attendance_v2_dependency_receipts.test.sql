-- #455: actual installed private source hooks and receipt checkpoint, rollback
-- only; no fake formal result, worker credentials, real data or V1 writes.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(47);

create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('45510000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.snap(o int,w int,lo date,hi date,e text) returns jsonb language sql volatile as $$
 select private.attendance_v2_dependency_snapshot(pg_temp.k(o),pg_temp.k(o+20),pg_temp.k(o+40),pg_temp.k(w),lo,hi,e)
$$;
create function pg_temp.pin(o int,w int,lo date,hi date,e text) returns text language sql volatile as $$
 select pg_temp.snap(o,w,lo,hi,e)->>'pin'
$$;
create function pg_temp.checkpoint(i int,o int,w int,e text,pin text,p_failed boolean default false)
returns jsonb language sql volatile as $$
 select private.attendance_v2_dependency_checkpoint(pg_temp.k(i),pg_temp.k(o),pg_temp.k(o+20),pg_temp.k(o+40),
  pg_temp.k(w),'2028-01-29','2028-03-05',e,pin,p_failed)
$$;

insert into public.organizations(id,name) values(pg_temp.k(1),'Synthetic #455 A'),(pg_temp.k(2),'Synthetic #455 B');
insert into private.attendance_v2_office_controls(organization_id,mode,state_version)
values(pg_temp.k(1),'formal',1),(pg_temp.k(2),'formal',2);
select ok((select count(*)=2 from private.attendance_v2_dependency_receipts where source_kind='mode'
 and organization_id in(pg_temp.k(1),pg_temp.k(2))), 'native mode transition receipts recorded');
select ok((select count(*)=2 and bool_and(relrowsecurity and relforcerowsecurity)
 from pg_class where oid in ('private.attendance_v2_dependency_receipts'::regclass,
 'private.attendance_v2_dependency_observations'::regclass)), 'dependency ledgers force RLS');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 cross join (values('private.attendance_v2_dependency_receipts'),('private.attendance_v2_dependency_observations')) q(table_name)
 where has_table_privilege(r.role_name,q.table_name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),
 'no direct runtime access');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 where n.nspname='private' and (p.proname like 'attendance_v2_dependency_%' or p.proname like 'attendance_v2_capture_dependency_%' or p.proname='attendance_v2_capture_identity_scope')
 and has_function_privilege(r.role_name,p.oid,'EXECUTE')), 'private dependency API has no runtime execute grant');
select ok(not exists(select 1 from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
 where t.tgname='attendance_v2_capture_dependency' and n.nspname<>'private'), 'no V1 change hook');
select is(pg_temp.snap(1,61,'2028-01-29','2028-03-05','time')->>'status','observed',
 'native receipt observation not formal result');
select is(pg_temp.snap(1,61,'2028-01-29','2028-03-05','time')->>'formalRecalculation','not-attested',
 'empty candidate cannot imply formal calculation');

create temp table base_pins as
select w,pg_temp.pin(1,w,'2028-01-29','2028-03-05','time') time_pin,
 pg_temp.pin(1,w,'2028-01-29','2028-03-05','payroll') payroll_pin
 from generate_series(61,70) w;
create temp table other_pins as select
 pg_temp.pin(2,61,'2028-01-29','2028-03-05','time') other_org,
 pg_temp.pin(1,61,'2028-04-01','2028-05-01','time') other_date,
 pg_temp.pin(1,61,'2028-01-01','2028-01-29','time') boundary;
select is(pg_temp.checkpoint(301,1,61,'time',(select time_pin from base_pins where w=61))->>'status','observed',
 'initial checkpoint is evidence only');
select is(pg_temp.checkpoint(301,1,61,'time',(select time_pin from base_pins where w=61))->>'status','replayed',
 'exact replay does not create a second checkpoint');

-- Existing #480 durable receipt is the actual bridge entry (not a mock).
select private.attendance_v2_capture_actual_change('manual-revision','455-fixture-1',
 pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(61),'2028-01-29',1);
select ok(pg_temp.pin(1,61,'2028-01-29','2028-03-05','time')<>(select time_pin from base_pins where w=61),
 'adjacent dependency day affects exact worker time window');
select ok((select bool_and(pg_temp.pin(1,w,'2028-01-29','2028-03-05','time')=time_pin)
 from base_pins where w<>61),'other nine workers keep time pins');
select ok((select bool_and(pg_temp.pin(1,w,'2028-01-29','2028-03-05','payroll')=payroll_pin)
 from base_pins where w<>61),'other nine workers keep payroll pins');
select is(pg_temp.pin(2,61,'2028-01-29','2028-03-05','time'),(select other_org from other_pins),
 'same worker identifier in other tenant remains independent');
select is(pg_temp.pin(1,61,'2028-04-01','2028-05-01','time'),(select other_date from other_pins),
 'nondependent month unchanged');
select is(pg_temp.pin(1,61,'2028-01-01','2028-01-29','time'),(select boundary from other_pins),
 'half-open end boundary unchanged');
select is(pg_temp.checkpoint(302,1,61,'time',(select time_pin from base_pins where w=61))->>'status','stale',
 'old checkpoint refused after actual revision');
select is(pg_temp.checkpoint(301,1,61,'time',(select time_pin from base_pins where w=61))->>'currentStatus','stale',
 'replay of prior observed request cannot masquerade as current');
select is(pg_temp.checkpoint(301,1,62,'time',(select time_pin from base_pins where w=62))->>'reason','request-conflict',
 'request id cannot cross subject scope');

create temp table changed_pins as select
 pg_temp.pin(1,61,'2028-01-29','2028-03-05','time') t,
 pg_temp.pin(1,61,'2028-01-29','2028-03-05','payroll') p;
-- Existing native rate ledger insert fires the payroll-only hook.
insert into private.attendance_v2_ordinary_payroll_rates(version,organization_id,employer_id,office_id,staff_id,
 assignment_version,employment_version,payroll_version,effective_from,effective_until,hourly_yen,source_id,recorded_at)
values(455100000001,pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(61),1,1,1,'2028-02-01','2028-03-01',1600,pg_temp.k(601),now());
select is(pg_temp.pin(1,61,'2028-01-29','2028-03-05','time'),(select t from changed_pins),
 'native hourly rate cannot invalidate time');
select ok(pg_temp.pin(1,61,'2028-01-29','2028-03-05','payroll')<>(select p from changed_pins),
 'native hourly rate invalidates dependent payroll');
select is(pg_temp.pin(1,62,'2028-01-29','2028-03-05','payroll'),(select payroll_pin from base_pins where w=62),
 'rate change does not invalidate another worker');

-- 50 actual source-row insertions, exact predecessor and scope retained.
-- These are native source-table fixtures, not invented grant approvals.
do $$
declare i int; prev uuid;
begin
 for i in 1..50 loop
  insert into private.attendance_v2_external_work_declarations(
   declaration_id,request_id,organization_id,employer_id,office_id,worker_id,
   subject_person_id,actor_id,work_date,mode_version,assignment_version,employment_version,
   evidence_pins,submit_grant_version,previous_id,declaration_kind,intervals,revision_reason,recorded_at)
  values(pg_temp.k(700+i),pg_temp.k(800+i),pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(61),
   pg_temp.k(81),pg_temp.k(91),'2028-02-04',1,1,1,'{}',1,prev,
   'intervals',jsonb_build_array(jsonb_build_object('startSecond',36000,'endSecond',36000+i,'contractOrder','earlier','scheduledStatus','scheduled')),
   case when prev is null then 'initial' else 'time' end,now());
  prev:=pg_temp.k(700+i);
 end loop;
end$$;
select is((select count(*)::int from private.attendance_v2_dependency_receipts
 where organization_id=pg_temp.k(1) and source_kind='external-declaration'),50,'all 50 source revisions have distinct durable receipts');
select is((pg_temp.snap(1,61,'2028-01-29','2028-03-05','time')->>'receiptCount')::bigint,52::bigint,
 'one snapshot coalesces fifty changes plus original and mode, excluding payroll');
select is(pg_temp.pin(1,62,'2028-01-29','2028-03-05','time'),(select time_pin from base_pins where w=62),
 '50 changes do not invalidate unrelated worker');
insert into private.attendance_v2_external_work_reviews(declaration_id,review_id,request_id,organization_id,actor_id,reviewer_person_id,
 confirm_grant_version,evidence_pins,outcome,recorded_at)
values(pg_temp.k(750),pg_temp.k(901),pg_temp.k(902),pg_temp.k(1),pg_temp.k(93),pg_temp.k(83),2,'{}','confirmed',now());
select is((select count(*)::int from private.attendance_v2_dependency_receipts where source_kind='external-review'
 and organization_id=pg_temp.k(1)),1,'actual review insertion also changes time evidence');
select is((select count(*)::int from private.attendance_v2_external_work_declarations where organization_id=pg_temp.k(1)),50,
 'all original immutable declarations preserved');

create temp table retry_pin as select pg_temp.pin(1,61,'2028-01-29','2028-03-05','time') pin;
select is(pg_temp.checkpoint(303,1,61,'time',(select pin from retry_pin),true)->>'status','failed',
 'failed observation recorded distinctly');
select is(pg_temp.checkpoint(304,1,61,'time',(select pin from retry_pin))->>'status','observed',
 'new request can retry unchanged evidence');
select is((select outcome from private.attendance_v2_dependency_observations where request_id=pg_temp.k(303)),'failed',
 'old failure witness remains immutable');
savepoint receipt_rollback;
select private.attendance_v2_capture_actual_change('manual-revision','455-rolled-back',pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(61),'2028-02-03',1);
rollback to receipt_rollback;
select is(pg_temp.pin(1,61,'2028-01-29','2028-03-05','time'),(select pin from retry_pin),
 'rollback of native receipt does not invalidate committed scope');
select private.attendance_v2_capture_actual_change('manual-revision','455-fixture-1',
 pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(61),'2028-01-29',1);
select is(pg_temp.pin(1,61,'2028-01-29','2028-03-05','time'),(select pin from retry_pin),
 'identical native receipt resend does not change pin');
-- Native approved attribution, then narrower replacement. Keep both old
-- and new effective ranges invalidated; payroll revision changes only pay.
insert into public.staffs(id,organization_id,name) values(pg_temp.k(931),pg_temp.k(1),'Synthetic #455 assignment');
insert into private.attendance_v2_identity_people values(pg_temp.k(81),now()-interval '3 days',now()-interval '2 days',pg_temp.k(92),pg_temp.k(950));
insert into private.attendance_v2_identity_employers values(pg_temp.k(21),now()-interval '3 days',now()-interval '2 days',pg_temp.k(92),pg_temp.k(951));
insert into private.attendance_v2_identity_staff values(pg_temp.k(61),pg_temp.k(21),pg_temp.k(81),now()-interval '3 days',now()-interval '2 days',pg_temp.k(92),pg_temp.k(952));
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,
 employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values('assignment',pg_temp.k(953),pg_temp.k(21),pg_temp.k(61),pg_temp.k(1),pg_temp.k(931),pg_temp.k(954),
 'approved','2028-01-01','2028-04-01',now()-interval '1 day',now()-interval '1 hour',pg_temp.k(92),pg_temp.k(955));
create temp table old_assignment as select pg_temp.pin(1,61,'2028-01-01','2028-02-01','time') pin;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,
 employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,
 'approved','2028-02-01','2028-04-01',now(),now(),approved_by,pg_temp.k(956),version
from private.attendance_v2_identity_revisions where entity_id=pg_temp.k(953);
select ok(pg_temp.pin(1,61,'2028-01-01','2028-02-01','time')<>(select pin from old_assignment),
 'narrower assignment revision invalidates removed old interval as well as new');
select is((select count(*)::int from private.attendance_v2_dependency_receipts where source_kind='identity-assignment'
 and organization_id=pg_temp.k(1) and employer_id=pg_temp.k(21) and worker_id=pg_temp.k(61)),3,
 'old/new native assignment receipts recorded without rewriting old version');
create temp table prior_contract as select pg_temp.pin(1,61,'2028-02-01','2028-03-01','time') t,
 pg_temp.pin(1,61,'2028-02-01','2028-03-01','payroll') p;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,employment_contract_id,
 state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values('payroll',pg_temp.k(957),pg_temp.k(21),pg_temp.k(61),pg_temp.k(954),'approved',
 '2028-02-01','2028-03-01',now(),now(),pg_temp.k(92),pg_temp.k(958));
select is(pg_temp.pin(1,61,'2028-02-01','2028-03-01','time'),(select t from prior_contract),
 'native payroll contract does not invalidate time');
select ok(pg_temp.pin(1,61,'2028-02-01','2028-03-01','payroll')<>(select p from prior_contract),
 'native payroll contract resolves worker assignment range for pay only');

-- Identity source permits open-ended effective intervals. A newly
-- observed true assignment with unbounded lower/upper endpoints must not
-- throw during source-key encoding or evade finite-window invalidation.
insert into public.staffs(id,organization_id,name) values(pg_temp.k(981),pg_temp.k(2),'Synthetic #455 open assignment');
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,
 employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values('assignment',pg_temp.k(982),pg_temp.k(21),pg_temp.k(61),pg_temp.k(2),pg_temp.k(981),pg_temp.k(983),
 'approved','-infinity',null,now()-interval '1 day',now()-interval '1 hour',pg_temp.k(92),pg_temp.k(984));
create temp table open_pins as select
 private.attendance_v2_dependency_snapshot(pg_temp.k(2),pg_temp.k(21),pg_temp.k(42),pg_temp.k(61),'2028-09-01','2028-10-01','time')->>'pin' t;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,
 state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values('employment',pg_temp.k(983),pg_temp.k(21),pg_temp.k(61),'approved',
 '-infinity',null,now(),now(),pg_temp.k(92),pg_temp.k(985));
select ok(exists(select 1 from private.attendance_v2_dependency_receipts where source_kind='identity-employment'
 and organization_id=pg_temp.k(2) and employer_id=pg_temp.k(21) and worker_id=pg_temp.k(61)
 and effective_from='-infinity'::date and effective_until='infinity'::date),
 'native open employment and assignment preserve both infinite endpoints');
select ok(private.attendance_v2_dependency_snapshot(pg_temp.k(2),pg_temp.k(21),pg_temp.k(42),pg_temp.k(61),'2028-09-01','2028-10-01','time')->>'pin'
 <>(select t from open_pins),'open-ended source invalidates an actual finite dependent window');

-- A native confirmed office-wide source version invalidates all and only
-- the selected employer/office, without inventing individual worker grants.
create temp table prior_office as select pg_temp.pin(1,62,'2028-02-01','2028-03-01','time') this_office,
 private.attendance_v2_dependency_snapshot(pg_temp.k(1),pg_temp.k(21),pg_temp.k(42),pg_temp.k(62),'2028-02-01','2028-03-01','time')->>'pin' other_office;
insert into private.attendance_v2_office_source_decisions(
 decision_id,review_id,organization_id,employer_id,office_id,binding_version,grant_version,mode_version,
 action_actor_id,office_label,approver_version,approver_actor_id,approver_person_id,approval_basis_id,rule_revision_id,
 source_selection,effective_from,effective_until,evidence_checked_at,recorded_at,expires_at)
values(pg_temp.k(971),pg_temp.k(972),pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),1,1,1,
 pg_temp.k(93),'Synthetic #455 office',2,pg_temp.k(94),pg_temp.k(95),pg_temp.k(973),pg_temp.k(974),
 'manual','2028-02-01','2028-03-01',now(),now(),now()+interval '10 minutes');
insert into private.attendance_v2_office_source_revisions(organization_id,employer_id,office_id,decision_id,
 source_selection,effective_from,effective_until,recorded_at)
values(pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(971),'manual','2028-02-01','2028-03-01',now());
select ok(pg_temp.pin(1,62,'2028-02-01','2028-03-01','time')<>(select this_office from prior_office),
 'native office source invalidates another dependent worker in the same office');
select is(private.attendance_v2_dependency_snapshot(pg_temp.k(1),pg_temp.k(21),pg_temp.k(42),pg_temp.k(62),'2028-02-01','2028-03-01','time')->>'pin',
 (select other_office from prior_office),'office source does not touch another office');
update retry_pin set pin=pg_temp.pin(1,61,'2028-01-29','2028-03-05','time');
update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.k(1);
select is(pg_temp.snap(1,61,'2028-01-29','2028-03-05','time')->>'reason','stopped','emergency stop blocks observation');
select is(pg_temp.checkpoint(305,1,61,'time',(select pin from retry_pin))->>'status','held','stop blocks old checkpoint');
update private.attendance_v2_office_controls set mode='formal' where organization_id=pg_temp.k(1);
select is(pg_temp.checkpoint(306,1,61,'time',(select pin from retry_pin))->>'status','stale','resume generation rejects old pin');
select is(private.attendance_v2_dependency_native_time(pg_temp.k(1),pg_temp.k(999))->>'status','denied','no guessed native case admission');

select is((select count(*)::int from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
 where t.tgname='attendance_v2_capture_dependency' and n.nspname='private' and not t.tgisinternal
 and c.relname in ('attendance_v2_actual_change_receipts','attendance_v2_external_work_declarations','attendance_v2_external_work_reviews','attendance_v2_schedule_versions','attendance_v2_holiday_calendar_versions','attendance_v2_office_source_revisions','attendance_v2_ordinary_rule_revisions','attendance_v2_ordinary_rule_withdrawals','attendance_v2_ordinary_payroll_rates','attendance_v2_payroll_source_selections','attendance_v2_payroll_source_withdrawals','attendance_v2_payroll_item_master_selections','attendance_v2_payroll_item_master_withdrawals','attendance_v2_payroll_ordinary_value_selections','attendance_v2_payroll_ordinary_value_withdrawals','attendance_v2_identity_revisions','attendance_v2_office_controls')),17,
 'exact private source hooks installed');
select ok(position('dependency_after is distinct from dependency_before' in pg_get_functiondef(
 'private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0,
 'native time frame does not return a pin from a changed dependency set');
select ok(position('dependency_after is distinct from dependency_before' in pg_get_functiondef(
 'public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid)'::regprocedure))>0,
 'native salary candidate rechecks its exact pay period receipts');
select ok(position('dependencyPin' in pg_get_functiondef('private.attendance_v2_payroll_verification_case(uuid,uuid,boolean)'::regprocedure))>0
 and position('attendance_v2_dependency_lock(p_org)' in pg_get_functiondef('private.attendance_v2_payroll_verification_case(uuid,uuid,boolean)'::regprocedure))>0,
 'native verification binds actor-independent receipt pin and retains write CAS lock');

select * from finish();
rollback;
