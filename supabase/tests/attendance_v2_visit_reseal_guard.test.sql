-- #291. Rollback-only trigger test. Private synthetic inserts exercise
-- #203 head transitions, #411 lineage and #480 receipts, not human grants.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(52);
select ok((select count(*)=3 and bool_and(not p.prosecdef and p.provolatile='v'
  and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
  and not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
    where has_function_privilege(r.actor,p.oid,'EXECUTE')))
  from pg_proc p where p.pronamespace='private'::regnamespace and p.proname in
    ('attendance_v2_guard_visit_reseal','attendance_v2_guard_visit_declaration','attendance_v2_guard_visit_review')),
  'the three private functions are not callable by runtime roles');
select ok((select count(*)=2 and bool_and(t.tgtype=7 and t.tgenabled='O' and t.tgrelid in
    ('private.attendance_v2_visit_duty_declarations'::regclass,'private.attendance_v2_visit_duty_reviews'::regclass))
  from pg_trigger t where t.tgname='attendance_v2_visit_reseal_guard'),
  'BEFORE INSERT on the two V2 visit duty ledgers only');

create function pg_temp.k(i int) returns uuid language sql immutable as $$
  select ('60000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
insert into public.organizations(id,name) values(pg_temp.k(1),'Synthetic office');
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.k(1),'formal');
insert into private.attendance_v2_identity_employers
select pg_temp.k(i),now()-interval '2 days',now()-interval '1 day',pg_temp.k(5),pg_temp.k(i+1000)
  from (values(2),(12)) a(i);
create function pg_temp.epoch() returns bigint language sql stable as $$
  select state_version from private.attendance_v2_office_controls where organization_id=pg_temp.k(1)
$$;
create function pg_temp.declare_visit(i int,d date,prior int default null,org int default 1,employer int default 2,
  office int default 3,worker int default 4,mode_offset int default 0,observed boolean default true,pin text default repeat('1',64))
returns void language sql as $$
  insert into private.attendance_v2_visit_duty_declarations
    (declaration_id,request_id,organization_id,employer_id,office_id,worker_id,subject_person_id,actor_id,work_date,mode_version,
     assignment_version,employment_version,binding_version,view_grant_version,submit_grant_version,evidence_pins,
     source_pin,source_observed,previous_id,duty_kind,intervals,complete,revision_reason,recorded_at)
  values(pg_temp.k(i),gen_random_uuid(),pg_temp.k(org),pg_temp.k(employer),pg_temp.k(office),pg_temp.k(worker),
    pg_temp.k(5),pg_temp.k(6),d,pg_temp.epoch()+mode_offset,1,2,3,4,5,'{}',pin,observed,pg_temp.k(prior),
    case when i in (102,115) then 'work' else 'no-work' end,
    case when i in (102,115) then '[{"kind":"work","category":"internal","startSecond":36000,"endSecond":39600}]'::jsonb else '[]'::jsonb end,
    i<>115,case when prior is null then 'initial' else 'correction' end,clock_timestamp())
$$;
create function pg_temp.review_visit(i int,decision text) returns void language sql as $$
  insert into private.attendance_v2_visit_duty_reviews(declaration_id,request_id,organization_id,actor_id,reviewer_person_id,
    confirm_grant_version,evidence_pins,source_pin,outcome,reason,recorded_at)
  select declaration_id,gen_random_uuid(),organization_id,pg_temp.k(7),pg_temp.k(8),8,'{}',source_pin,decision,
    case when decision='returned' then 'incomplete' end,clock_timestamp()
  from private.attendance_v2_visit_duty_declarations where declaration_id=pg_temp.k(i)
$$;
insert into private.attendance_v2_close_heads(organization_id,staff_id,close_kind,period_start,period_end_exclusive,state)
values(pg_temp.k(1),pg_temp.k(4),'attendance','2026-08-01','2026-09-01','open');
create function pg_temp.seal(i int,worker int default 4) returns void language plpgsql as $$
declare result_id bigint; head_id bigint; ticket uuid; receipt jsonb; other_day jsonb;
begin
  insert into private.attendance_v2_month_close_cases(organization_id,employer_id,office_id,worker_id,period_start,
    binding_version,read_grant,finalize_grant,operator_id,mode_version,office_label,recorded_at,expires_at,recorded_by_role)
  values(pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(worker),'2026-08-01',3,5,6,pg_temp.k(9),pg_temp.epoch(),
    'Synthetic',now(),now()+interval '10 minutes',session_user) returning case_id into ticket;
  insert into private.attendance_v2_sealed_results(organization_id,staff_id,close_kind,period_start,period_end_exclusive,
    mode_version,input_revision,rule_revision,result_revision,source_revision,confirmed_worked_seconds)
  values(pg_temp.k(1),pg_temp.k(worker),'attendance','2026-08-01','2026-09-01',pg_temp.epoch(),'input','rule','result-'||i,'source',
    case when i=102 then 3600 else 0 end) returning result_version into result_id;
  update private.attendance_v2_close_heads set state='finalized',active_result_version=result_id
  where organization_id=pg_temp.k(1) and staff_id=pg_temp.k(worker) and close_kind='attendance' and period_start='2026-08-01'
  returning head_version into head_id;
  select jsonb_build_object('sourceKind','visit-duty','state',case when i=102 then 'work' else 'confirmed-nonwork' end,
    'day','2026-08-01','assignmentVersion',1,'employmentVersion',2,'settingRevision',3,'settingHeadVersion',4,
    'sourceRevision',(select revision from private.attendance_v2_visit_duty_declarations where declaration_id=pg_temp.k(i)),
    -- The seal includes the approval version. The underlying V1 pin
    -- remains identical through a return and resubmission.
    'approvedRevision',revision,'sourcePin',private.attendance_v2_month_close_hash(jsonb_build_array(source_pin,revision)))
    into strict receipt from private.attendance_v2_visit_duty_reviews
    where declaration_id=pg_temp.k(i);
  select receipt||jsonb_build_object('day','2026-08-02','state','confirmed-nonwork',
    'sourceRevision',d.revision,'approvedRevision',r.revision,
    'sourcePin',private.attendance_v2_month_close_hash(jsonb_build_array(r.source_pin,r.revision)))
    into strict other_day from private.attendance_v2_visit_duty_declarations d
    join private.attendance_v2_visit_duty_reviews r using(declaration_id)
    where d.declaration_id=pg_temp.k(118);
  insert into private.attendance_v2_month_close_artifacts(result_version,case_id,organization_id,employer_id,office_id,worker_id,
    period_start,period_end_exclusive,mode_version,head_version,days,sealed_at)
  select result_id,ticket,pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(worker),'2026-08-01','2026-09-01',
    pg_temp.epoch(),head_id,jsonb_agg(case when worker=4 and n=0 then receipt when worker=4 and n=1 then other_day
      else jsonb_build_object('day',date '2026-08-01'+n) end order by n),
    clock_timestamp() from generate_series(0,30) n;
end $$;

select pg_temp.declare_visit(101,'2026-08-01');
select pg_temp.review_visit(101,'confirmed');
select pg_temp.declare_visit(118,'2026-08-02');
select pg_temp.review_visit(118,'confirmed');
-- Stage the unrelated synthetic pending row before the fake seal. The
-- real close cannot have an unresolved day. This is for the review
-- trigger checks below, independently of the manifest validator.
select pg_temp.declare_visit(103,'2026-08-31');
select pg_temp.seal(101);
select ok((select relrowsecurity and relforcerowsecurity from pg_class
  where oid='private.attendance_v2_visit_source_changes'::regclass),'source observations require RLS');
select is((select pg_get_constraintdef(oid) from pg_constraint where contype='p'
  and conrelid='private.attendance_v2_visit_source_changes'::regclass),
  'PRIMARY KEY (result_version, origin_revision)','one observation per day of the original seal');
select ok(not exists(select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
  where has_table_privilege(r.actor,'private.attendance_v2_visit_source_changes','select,insert,update,delete,truncate,references,trigger')
    or has_function_privilege(r.actor,'private.attendance_v2_record_visit_source_change()','EXECUTE')
    or has_function_privilege(r.actor,'private.attendance_v2_visit_change_settings_match(jsonb,jsonb)','EXECUTE')
    or has_function_privilege(r.actor,'private.attendance_v2_visit_observed_change(bigint,timestamptz)','EXECUTE')),
  'runtime roles cannot read, manufacture or rewrite a source observation');
select ok(exists(select from pg_trigger where tgrelid='private.attendance_v2_visit_source_changes'::regclass
  and tgfoid='private.attendance_v2_privilege_immutable()'::regprocedure and tgenabled='O' and tgtype=58),
  'observations are append-only');
select is(private.attendance_v2_visit_change_settings_match('{"settingRevision":3,"settingHeadVersion":4}',
  '{"status":"configured","sourceSelection":"care_records","selectionRevision":3,"headVersion":4}'),
  true,'a fully observed change requires the same office selection and head as the seal');
select is(private.attendance_v2_visit_change_settings_match('{"settingRevision":3,"settingHeadVersion":4}',
  '{"status":"configured","sourceSelection":"care_records","selectionRevision":3,"headVersion":5}'),
  false,'a later setting for another period cannot be certified as a V1 change');
select is(private.attendance_v2_visit_change_settings_match('{"settingRevision":3,"settingHeadVersion":4}',
  '{"status":"configured","sourceSelection":"care_records","selectionRevision":4,"headVersion":4}'),
  false,'a different applicable setting invalidates the transition');
select is(private.attendance_v2_visit_change_settings_match('{}','{"status":"configured","sourceSelection":"care_records"}'),
  false,'absent pins cannot match even if both are absent');
select throws_ok($$select pg_temp.declare_visit(114,'2026-08-01',101,pin=>repeat('2',64))$$,
  '23514',null,'a different pin without an authenticated full observation cannot record the change');
select is((select count(*) from private.attendance_v2_visit_source_changes where organization_id=pg_temp.k(1)),
  0::bigint,'the failed write did not mint evidence');
select ok(not exists(select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
  where has_function_privilege(r.actor,
    'private.attendance_v2_correction_waits_for_month(uuid,uuid,uuid,uuid,date,bigint)','EXECUTE')),
  'correction admission cannot be used as a worker status lookup');
select ok(not exists(select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
  where has_function_privilege(r.actor,
    'private.attendance_v2_visit_correction_source_held(uuid,uuid,uuid,uuid,date,bigint,bigint,boolean,text)','EXECUTE')),
  'the sealed source comparison stays private');
select throws_ok($$select pg_temp.declare_visit(114,'2026-08-01',101,observed=>false)$$,'23514','attendance visit month awaiting reseal',
  'an incomplete V1 observation cannot become a stranded correction');
select is(private.attendance_v2_visit_correction_source_held(pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(4),
  '2026-08-01',pg_temp.epoch(),3,true,repeat('2',64)),false,'a changed but observed direct correction still has its original path');
select lives_ok($$select pg_temp.declare_visit(115,'2026-08-01',101)$$,'a finalized month allows a genuine new correction');
select throws_ok($$select pg_temp.declare_visit(116,'2026-08-01',115)$$,'23514','attendance visit month awaiting reseal',
  'a pending correction stays the reviewable head');
select is(private.attendance_v2_correction_waits_for_month(pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(4),
  '2026-08-02',pg_temp.epoch()),false,'a pending day does not block a different day');
select lives_ok($$select pg_temp.review_visit(115,'returned')$$,'pending visit is still reviewable');
select throws_ok($$select pg_temp.declare_visit(116,'2026-08-01',115,pin=>repeat('2',64))$$,'23514','attendance visit month awaiting reseal',
  'a changed source after return needs all historical grants');
select is(private.attendance_v2_correction_waits_for_month(pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(4),
  '2026-08-02',pg_temp.epoch()),false,'a return does not block a different day');
select lives_ok($$select pg_temp.declare_visit(102,'2026-08-01',115)$$,'the returned day can be resubmitted');
select lives_ok($$select pg_temp.review_visit(102,'confirmed')$$,'confirmation before reopen remains possible');
select throws_ok($$select pg_temp.declare_visit(104,'2026-08-01',102)$$,'23514','attendance visit month awaiting reseal',
  'a confirmed day cannot be submitted again on the same source');
select throws_ok($$select pg_temp.declare_visit(104,'2026-08-01',102,pin=>repeat('2',64))$$,'23514','attendance visit month awaiting reseal',
  'a changed source after confirmation still needs the grants of every predecessor');
select throws_ok($$select pg_temp.declare_visit(105,'2026-08-20')$$,'23514','attendance visit month awaiting reseal',
  'another day still requires its own original approval in the seal');
update private.attendance_v2_close_heads set state='reopened',active_result_version=null
  where organization_id=pg_temp.k(1) and staff_id=pg_temp.k(4) and close_kind='attendance' and period_start='2026-08-01';
insert into private.attendance_v2_month_reopen_events(organization_id,employer_id,office_id,worker_id,period_start,period_end_exclusive,
  prior_result_version,prior_head_version,reopened_head_version,visit_approval_version,visit_source_pin,corrected_work_date,
  mode_version,binding_version,actor_id,read_grant_version,reopen_grant_version,reason,reopened_at)
select a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.result_version,
  a.head_version,h.head_version,r.revision,private.attendance_v2_month_close_hash(jsonb_build_array(r.source_pin,r.revision)),
  '2026-08-01',a.mode_version,3,pg_temp.k(9),5,7,'Synthetic',clock_timestamp()
from private.attendance_v2_month_close_artifacts a
join private.attendance_v2_close_heads h on h.last_sealed_result_version=a.result_version
join private.attendance_v2_visit_duty_reviews r on r.declaration_id=pg_temp.k(102)
where a.organization_id=pg_temp.k(1);

select throws_ok($$select pg_temp.declare_visit(104,'2026-08-01',102)$$,'23514','attendance visit month awaiting reseal',
  'a second correction cannot replace the pinned visit version');
select throws_ok($$select pg_temp.declare_visit(105,'2026-08-20')$$,'23514','attendance visit month awaiting reseal',
  'another day of that month cannot change the manifest');
select throws_ok($$select pg_temp.review_visit(103,'confirmed')$$,'23514','attendance visit month awaiting reseal',
  'a review of the last day cannot confirm while reopened');
select throws_ok($$select pg_temp.review_visit(103,'returned')$$,'23514','attendance visit month awaiting reseal',
  'a return would also change the pinned manifest');
select is((select count(*) from private.attendance_v2_actual_change_receipts where organization_id=pg_temp.k(1)),9::bigint,
  'rejected writes append no change receipts');
select lives_ok($$select pg_temp.declare_visit(106,'2026-07-31')$$,'the previous month is unaffected');
select lives_ok($$select pg_temp.declare_visit(107,'2026-09-01')$$,'the exclusive end is unaffected');
select lives_ok($$select pg_temp.review_visit(107,'confirmed')$$,'an adjacent month can still be confirmed');
select lives_ok($$select pg_temp.declare_visit(108,'2026-08-20',org=>11)$$,'another organization is unaffected');
select lives_ok($$select pg_temp.declare_visit(109,'2026-08-20',employer=>12)$$,'another employer is unaffected');
select lives_ok($$select pg_temp.declare_visit(110,'2026-08-20',office=>13)$$,'another office is unaffected');
select lives_ok($$select pg_temp.declare_visit(111,'2026-08-20',worker=>14)$$,'another worker is unaffected');
select lives_ok($$select pg_temp.declare_visit(112,'2026-08-20',mode_offset=>1)$$,'another mode version is unaffected');
select lives_ok($$select pg_temp.seal(102)$$,'the one-day reseal can still link to its original immutable approval');
select lives_ok($$select pg_temp.declare_visit(104,'2026-08-01',102)$$,'the historical reopen no longer prevents a correction');
select lives_ok($$select pg_temp.declare_visit(117,'2026-08-02',118)$$,'a second sealed day accepts its own correction');
select throws_ok($$select pg_temp.declare_visit(119,'2026-08-02',117)$$,'23514','attendance visit month awaiting reseal',
  'the second pending day also keeps its reviewable head');
select lives_ok($$select pg_temp.review_visit(104,'confirmed')$$,'the new correction can be confirmed after reseal');
select lives_ok($$select pg_temp.review_visit(117,'returned')$$,'a separate day may be returned after confirmation of the first');
select lives_ok($$select pg_temp.declare_visit(119,'2026-08-02',117)$$,'the other day can be resubmitted on its own lineage');

-- A separate worker isolates manual admission. These are private
-- synthetic receipts, not an authenticated close or a payroll result.
insert into private.attendance_v2_manual_initial_submissions
  (request_id,organization_id,employer_id,office_id,worker_id,actor_id,legacy_staff_id,work_date,mode_version,
   grant_version,binding_version,office_binding_version,selection_revision,selection_head_version,person_pins,
   intervals,provisional_worked_seconds,confirmed_by_subject_at)
values(gen_random_uuid(),pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(124),pg_temp.k(125),pg_temp.k(126),
  '2026-08-03',pg_temp.epoch(),1,2,3,4,5,'{}','[]',3600,clock_timestamp());
insert into private.attendance_v2_manual_initial_reviews
  (source_revision,organization_id,employer_id,office_id,worker_id,work_date,mode_version,policy_version,
   view_grant_version,approve_grant_version,actor_id,request_id,actor_person_id,selection_revision,selection_head_version,state,decided_at)
select revision,organization_id,employer_id,office_id,worker_id,work_date,mode_version,1,2,3,
  pg_temp.k(7),gen_random_uuid(),pg_temp.k(8),4,5,'approved',clock_timestamp()
from private.attendance_v2_manual_initial_submissions where worker_id=pg_temp.k(124);
insert into private.attendance_v2_close_heads(organization_id,staff_id,close_kind,period_start,period_end_exclusive,state)
values(pg_temp.k(1),pg_temp.k(124),'attendance','2026-08-01','2026-09-01','open');
select pg_temp.seal(102,124);
create function pg_temp.manual_held(d date) returns boolean language sql stable as $$
  select private.attendance_v2_correction_waits_for_month(pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(124),d,pg_temp.epoch())
$$;
insert into private.attendance_v2_manual_revision_events
  (initial_revision,initial_review_version,organization_id,actor_id,request_id,action,reason,intervals,
   worked_seconds,mode_version,policy_version,actor_scope,recorded_at)
select source_revision,version,organization_id,pg_temp.k(125),gen_random_uuid(),'submit','Synthetic','[]',
  7200,mode_version,1,'{}',clock_timestamp()
from private.attendance_v2_manual_initial_reviews where worker_id=pg_temp.k(124);
select is(pg_temp.manual_held('2026-08-04'),false,'a pending manual correction only holds its own submission slot');
insert into private.attendance_v2_ordinary_payroll_rates
  (version,organization_id,employer_id,office_id,staff_id,assignment_version,employment_version,payroll_version,
   effective_from,effective_until,hourly_yen,source_id,recorded_at)
values(nextval('private.attendance_v2_gate_version'),pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(124),
  1,2,3,'2026-08-01','2026-09-01',1600,gen_random_uuid(),clock_timestamp());
insert into private.attendance_v2_ordinary_payroll_cases
  (organization_id,employer_id,office_id,staff_id,binding_version,payroll_version,period_start,period_end,
   mode_version,close_result_version,rate_version,closure,classification,nonwork_pay,other_pay,source_id,source_fingerprint,
   review_actor,final_actor,release_actor,review_person,final_person,release_person,recorded_at,expires_at)
select a.organization_id,a.employer_id,a.office_id,a.worker_id,2,r.payroll_version,a.period_start,a.period_end_exclusive,
  a.mode_version,a.result_version,r.version,'{}','ordinary-only','none-confirmed','none-confirmed',gen_random_uuid(),repeat('e',64),
  pg_temp.k(131),pg_temp.k(132),pg_temp.k(133),pg_temp.k(134),pg_temp.k(135),pg_temp.k(136),
  clock_timestamp(),clock_timestamp()+interval '10 minutes'
from private.attendance_v2_month_close_artifacts a
join private.attendance_v2_ordinary_payroll_rates r on r.staff_id=a.worker_id where a.worker_id=pg_temp.k(124);
select is(pg_temp.manual_held('2026-08-04'),true,'a #230 reservation retains the single-day guard');
select is(pg_temp.manual_held('2026-08-03'),false,'the pending day can still be independently reviewed');
insert into private.attendance_v2_manual_revision_events
  (initial_revision,initial_review_version,previous_version,organization_id,actor_id,request_id,action,
   mode_version,policy_version,actor_scope,recorded_at)
select e.initial_revision,e.initial_review_version,e.version,e.organization_id,pg_temp.k(7),gen_random_uuid(),
  'approve',e.mode_version,e.policy_version,'{}',clock_timestamp()
from private.attendance_v2_manual_revision_events e join private.attendance_v2_manual_initial_submissions s
  on s.revision=e.initial_revision where s.worker_id=pg_temp.k(124);
select is(pg_temp.manual_held('2026-08-03'),true,'approval blocks a second manual correction of that day');
select is(pg_temp.manual_held('2026-08-04'),true,'the reserved month still requires the first day to be resealed');
select * from finish();
rollback;
