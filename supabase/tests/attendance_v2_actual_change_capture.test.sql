-- Technical trigger/rollback/ACL test on synthetic rows only. Direct
-- privileged fixture inserts do NOT attest human approval or authorization.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(34);

create temporary table capture_test_ids as
select pg_catalog.gen_random_uuid() org,pg_catalog.gen_random_uuid() employer,
  pg_catalog.gen_random_uuid() office,pg_catalog.gen_random_uuid() worker,
  pg_catalog.gen_random_uuid() own_actor,pg_catalog.gen_random_uuid() other_actor,
  pg_catalog.gen_random_uuid() legacy_staff,pg_catalog.gen_random_uuid() other_org,
  pg_catalog.gen_random_uuid() other_worker,pg_catalog.gen_random_uuid() nonwork_case,
  pg_catalog.gen_random_uuid() visit_id,pg_catalog.gen_random_uuid() next_visit_id;
-- #600 visit writes serialize on the same employer as month reopen/reseal.
insert into private.attendance_v2_identity_employers(employer_id,registered_at,approved_at,approved_by,approval_basis_id)
select employer,now()-interval '2 days',now()-interval '1 day',other_actor,pg_catalog.gen_random_uuid()
  from capture_test_ids;
create temporary table capture_expected (
  source_kind text not null, source_key text not null,
  organization_id uuid not null,employer_id uuid not null,office_id uuid not null,
  worker_id uuid not null,work_date date not null,mode_version bigint not null,
  primary key(source_kind,source_key)
);
create temporary table capture_baseline as select count(*) n from public.audit_events;

select ok((select relrowsecurity and relforcerowsecurity from pg_catalog.pg_class
  where oid='private.attendance_v2_actual_change_receipts'::regclass),'receipt table RLS enabled and forced');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) r(role_name)
  where has_table_privilege(r.role_name,'private.attendance_v2_actual_change_receipts',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),'receipt table inaccessible to runtime roles');
select ok((select count(*)=8 and bool_and(not p.prosecdef and not exists(select 1
  from unnest(array['anon','authenticated','service_role','mcp_import']) r(role_name)
  where has_function_privilege(r.role_name,p.oid,'EXECUTE')))
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.proname in (
  'attendance_v2_capture_actual_change','attendance_v2_capture_manual_initial','attendance_v2_capture_manual_initial_review',
  'attendance_v2_capture_manual_revision','attendance_v2_capture_nonwork_confirmation','attendance_v2_capture_nonwork_withdrawal',
  'attendance_v2_capture_visit_declaration','attendance_v2_capture_visit_review')),
  'all capture functions are non-definer and no runtime role can invoke them directly');
-- Catalog name columns use a system collation; compare exact finite sets
-- inside one query rather than pgTAP's cross-cursor record comparison.
select ok((select count(*)=7 and bool_and(c.relname::text in (
  'attendance_v2_manual_initial_reviews','attendance_v2_manual_initial_submissions',
  'attendance_v2_manual_revision_events','attendance_v2_nonwork_confirmations','attendance_v2_nonwork_withdrawals',
  'attendance_v2_visit_duty_declarations','attendance_v2_visit_duty_reviews'))
  from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid
  join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where t.tgname='attendance_v2_capture_actual_change' and n.nspname='private'
    and t.tgtype=5 and t.tgenabled='O'),
  'exact seven immutable native AFTER INSERT row sources');
select ok(not exists(select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid
  join pg_catalog.pg_namespace n on n.oid=c.relnamespace where t.tgname='attendance_v2_capture_actual_change'
  and n.nspname<>'private'),'no V1/public trigger');
select ok((select count(*)=9 and bool_and((a.attnum,a.attname::text) in (
  (1,'source_kind'),(2,'source_key'),(3,'organization_id'),(4,'employer_id'),(5,'office_id'),
  (6,'worker_id'),(7,'work_date'),(8,'mode_version'),(9,'captured_at')))
  from pg_catalog.pg_attribute a
  where a.attrelid='private.attendance_v2_actual_change_receipts'::regclass and a.attnum>0 and not a.attisdropped),
  'only opaque source key, exact canonical scope, day, mode and capture time');
select is((select count(*) from private.attendance_v2_actual_change_receipts r
  where r.organization_id=(select org from capture_test_ids)),0::bigint,'no implicit receipt for unobserved fixture');

with inserted as (
  insert into private.attendance_v2_manual_initial_submissions
    (request_id,organization_id,employer_id,office_id,worker_id,actor_id,legacy_staff_id,work_date,mode_version,
     grant_version,binding_version,office_binding_version,selection_revision,selection_head_version,person_pins,
     intervals,provisional_worked_seconds,confirmed_by_subject_at)
  select pg_catalog.gen_random_uuid(),org,employer,office,worker,own_actor,legacy_staff,date '2026-09-07',
    71,1,2,3,4,5,'{}'::jsonb,'[]'::jsonb,3600,pg_catalog.clock_timestamp() from capture_test_ids
  returning revision,organization_id,employer_id,office_id,worker_id,work_date,mode_version
)
insert into capture_expected select 'manual-initial',revision::text,organization_id,employer_id,office_id,worker_id,work_date,mode_version
from inserted;

with inserted as (
  insert into private.attendance_v2_manual_initial_reviews
    (source_revision,organization_id,employer_id,office_id,worker_id,work_date,mode_version,policy_version,
     view_grant_version,approve_grant_version,actor_id,request_id,actor_person_id,selection_revision,selection_head_version,state,decided_at)
  select s.revision,s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version,1,
    2,3,i.other_actor,pg_catalog.gen_random_uuid(),i.other_actor,4,5,'approved',pg_catalog.clock_timestamp()
    from private.attendance_v2_manual_initial_submissions s join capture_test_ids i on s.organization_id=i.org
  returning version,organization_id,employer_id,office_id,worker_id,work_date,mode_version
)
insert into capture_expected select 'manual-initial-review',version::text,organization_id,employer_id,office_id,worker_id,work_date,mode_version
from inserted;

with inserted as (
  insert into private.attendance_v2_manual_revision_events
    (initial_revision,initial_review_version,organization_id,actor_id,request_id,action,reason,intervals,
     worked_seconds,mode_version,policy_version,actor_scope,recorded_at)
  select s.revision,a.version,s.organization_id,i.own_actor,pg_catalog.gen_random_uuid(),'submit','synthetic fixture',
    '[]'::jsonb,7200,s.mode_version,1,'{}'::jsonb,pg_catalog.clock_timestamp()
    from private.attendance_v2_manual_initial_submissions s join private.attendance_v2_manual_initial_reviews a on a.source_revision=s.revision
    join capture_test_ids i on s.organization_id=i.org
  returning version,initial_revision
)
insert into capture_expected select 'manual-revision',r.version::text,s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version
  from inserted r join private.attendance_v2_manual_initial_submissions s on s.revision=r.initial_revision;

with inserted as (
  insert into private.attendance_v2_manual_revision_events
    (initial_revision,initial_review_version,previous_version,organization_id,actor_id,request_id,action,mode_version,
     policy_version,actor_scope,recorded_at)
  select s.revision,a.version,r.version,s.organization_id,i.other_actor,pg_catalog.gen_random_uuid(),'approve',s.mode_version,
    1,'{}'::jsonb,pg_catalog.clock_timestamp()
    from private.attendance_v2_manual_initial_submissions s join private.attendance_v2_manual_initial_reviews a on a.source_revision=s.revision
    join private.attendance_v2_manual_revision_events r on r.initial_revision=s.revision
    join capture_test_ids i on s.organization_id=i.org
  returning version,initial_revision
)
insert into capture_expected select 'manual-revision',r.version::text,s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version
  from inserted r join private.attendance_v2_manual_initial_submissions s on s.revision=r.initial_revision;

insert into private.attendance_v2_nonwork_cases
 (case_id,organization_id,employer_id,office_id,worker_id,legacy_staff_id,worker_actor_id,work_date,kind,evidence_id,
  evidence_fingerprint,reviewer_actor_id,pin,mode_version,recorded_by_role,recorded_at,expires_at)
select nonwork_case,org,employer,office,worker,legacy_staff,own_actor,date '2026-09-08','confirmed-no-work',
 pg_catalog.gen_random_uuid(),repeat('a',64),other_actor,'{}'::jsonb,71,current_user,statement_timestamp(),
 statement_timestamp()+interval '10 minutes' from capture_test_ids;
select is((select count(*) from private.attendance_v2_actual_change_receipts r
  where r.organization_id=(select org from capture_test_ids) and work_date=date '2026-09-08'),0::bigint,
  'nonwork case admission alone does not claim a day changed');

with inserted as (
  insert into private.attendance_v2_nonwork_confirmations (case_id,reviewer_actor_id,confirmed_at)
  select nonwork_case,other_actor,pg_catalog.clock_timestamp() from capture_test_ids returning case_id,revision
)
insert into capture_expected select 'nonwork-confirmation',a.revision::text,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.work_date,c.mode_version
  from inserted a join private.attendance_v2_nonwork_cases c using(case_id);
with inserted as (
  insert into private.attendance_v2_nonwork_withdrawals (case_id,basis_id,withdrawn_at,recorded_by_role)
  select nonwork_case,pg_catalog.gen_random_uuid(),pg_catalog.clock_timestamp(),current_user from capture_test_ids returning case_id
)
insert into capture_expected select 'nonwork-withdrawal',a.case_id::text,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.work_date,c.mode_version
  from inserted a join private.attendance_v2_nonwork_cases c using(case_id);

with inserted as (
  insert into private.attendance_v2_visit_duty_declarations
    (declaration_id,request_id,organization_id,employer_id,office_id,worker_id,subject_person_id,actor_id,work_date,mode_version,
     assignment_version,employment_version,binding_version,view_grant_version,submit_grant_version,evidence_pins,
     source_pin,source_observed,duty_kind,intervals,complete,revision_reason,recorded_at)
  select visit_id,pg_catalog.gen_random_uuid(),org,employer,office,worker,own_actor,own_actor,date '2026-09-09',71,
    1,2,3,4,5,'{}'::jsonb,repeat('b',64),true,'work','[]'::jsonb,true,'initial',pg_catalog.clock_timestamp() from capture_test_ids
  returning revision,organization_id,employer_id,office_id,worker_id,work_date,mode_version
)
insert into capture_expected select 'visit-declaration',revision::text,organization_id,employer_id,office_id,worker_id,work_date,mode_version
from inserted;

with inserted as (
  insert into private.attendance_v2_visit_duty_reviews
    (declaration_id,request_id,organization_id,actor_id,reviewer_person_id,confirm_grant_version,evidence_pins,
     source_pin,outcome,reason,recorded_at)
  select visit_id,pg_catalog.gen_random_uuid(),org,other_actor,other_actor,6,'{}'::jsonb,repeat('b',64),
    'returned','incomplete',pg_catalog.clock_timestamp() from capture_test_ids
  returning declaration_id,revision
)
insert into capture_expected select 'visit-review',r.revision::text,d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version
  from inserted r join private.attendance_v2_visit_duty_declarations d using(declaration_id);

with inserted as (
  insert into private.attendance_v2_visit_duty_declarations
    (declaration_id,request_id,organization_id,employer_id,office_id,worker_id,subject_person_id,actor_id,work_date,mode_version,
     assignment_version,employment_version,binding_version,view_grant_version,submit_grant_version,evidence_pins,
     source_pin,source_observed,previous_id,duty_kind,intervals,complete,revision_reason,recorded_at)
  select next_visit_id,pg_catalog.gen_random_uuid(),org,employer,office,worker,own_actor,own_actor,date '2026-09-09',71,
    1,2,3,4,5,'{}'::jsonb,repeat('c',64),true,visit_id,'work','[]'::jsonb,true,'correction',pg_catalog.clock_timestamp() from capture_test_ids
  returning revision,organization_id,employer_id,office_id,worker_id,work_date,mode_version
)
insert into capture_expected select 'visit-declaration',revision::text,organization_id,employer_id,office_id,worker_id,work_date,mode_version
from inserted;

with inserted as (
  insert into private.attendance_v2_visit_duty_reviews
    (declaration_id,request_id,organization_id,actor_id,reviewer_person_id,confirm_grant_version,evidence_pins,
     source_pin,outcome,recorded_at)
  select next_visit_id,pg_catalog.gen_random_uuid(),org,other_actor,other_actor,6,'{}'::jsonb,repeat('c',64),
    'confirmed',pg_catalog.clock_timestamp() from capture_test_ids returning declaration_id,revision
)
insert into capture_expected select 'visit-review',r.revision::text,d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version
  from inserted r join private.attendance_v2_visit_duty_declarations d using(declaration_id);

select is((select count(*) from capture_expected),10::bigint,'technical fixture includes both pending and decided/corrected native changes');
select set_eq($$select source_kind,source_key,organization_id,employer_id,office_id,worker_id,work_date,mode_version
  from private.attendance_v2_actual_change_receipts where organization_id=(select org from capture_test_ids)$$,
  $$select * from capture_expected$$,'one exact scoped receipt per durable source event');
select is((select count(*) from private.attendance_v2_actual_change_receipts r
  where r.organization_id=(select org from capture_test_ids) and work_date=date '2026-09-07'),4::bigint,
  'same-day manual corrections keep separate durable original and successor receipts');
select is((select count(*) from private.attendance_v2_actual_change_receipts r
  where r.organization_id=(select org from capture_test_ids) and work_date=date '2026-09-09'),4::bigint,
  'visit return/correction/confirmation remain distinct receipts');
select is((select count(*) from private.attendance_v2_actual_change_receipts r
  where r.organization_id=(select org from capture_test_ids) and work_date=date '2026-09-08'),2::bigint,
  'nonwork confirmation and withdrawal both captured, no inferred zero');

-- Replaying a duplicate native insert is inert; a repeated internal receipt
-- is idempotent and never changes its capture time.
create temporary table capture_original as select r.* from private.attendance_v2_actual_change_receipts r
  where r.organization_id=(select org from capture_test_ids);
insert into private.attendance_v2_manual_initial_submissions
  select s.* from private.attendance_v2_manual_initial_submissions s join capture_test_ids i on s.organization_id=i.org
  where true on conflict (revision) do nothing;
do $$ begin
  perform private.attendance_v2_capture_actual_change(source_kind,source_key,organization_id,employer_id,office_id,worker_id,work_date,mode_version)
    from capture_expected where source_kind='manual-initial';
end $$;
select set_eq($$select * from private.attendance_v2_actual_change_receipts where organization_id=(select org from capture_test_ids)$$,
  $$select * from capture_original$$,'source replay and exact duplicate receipt preserve old evidence');

select throws_ok($$select private.attendance_v2_capture_actual_change(e.source_kind,e.source_key,e.organization_id,e.employer_id,
  e.office_id,i.other_worker,e.work_date,e.mode_version) from capture_expected e cross join capture_test_ids i
  where e.source_kind='manual-initial'$$,'23514','attendance change receipt scope mismatch',
  'contradictory scope under same immutable event key cannot overwrite or be deemed duplicate');

-- Source and receipt roll back together. The different scope intentionally
-- cannot become an affected day of the first worker.
savepoint source_rollback;
insert into private.attendance_v2_manual_initial_submissions
  (request_id,organization_id,employer_id,office_id,worker_id,actor_id,legacy_staff_id,work_date,mode_version,
   grant_version,binding_version,office_binding_version,selection_revision,selection_head_version,person_pins,
   intervals,provisional_worked_seconds,confirmed_by_subject_at)
select pg_catalog.gen_random_uuid(),other_org,employer,office,other_worker,own_actor,legacy_staff,date '2026-09-10',
  72,1,2,3,4,5,'{}'::jsonb,'[]'::jsonb,3600,pg_catalog.clock_timestamp() from capture_test_ids;
rollback to source_rollback;
select is((select count(*) from private.attendance_v2_manual_initial_submissions s
  where s.organization_id=(select other_org from capture_test_ids)),0::bigint,'source rollback removes technical fixture write');
select is((select count(*) from private.attendance_v2_actual_change_receipts r
  where r.organization_id=(select other_org from capture_test_ids)),0::bigint,'source rollback removes its receipt too');

insert into private.attendance_v2_manual_initial_submissions
  (request_id,organization_id,employer_id,office_id,worker_id,actor_id,legacy_staff_id,work_date,mode_version,
   grant_version,binding_version,office_binding_version,selection_revision,selection_head_version,person_pins,
   intervals,provisional_worked_seconds,confirmed_by_subject_at)
select pg_catalog.gen_random_uuid(),other_org,employer,office,other_worker,own_actor,legacy_staff,date '2026-09-10',
  72,1,2,3,4,5,'{}'::jsonb,'[]'::jsonb,3600,pg_catalog.clock_timestamp() from capture_test_ids;
select is((select count(*) from private.attendance_v2_actual_change_receipts r cross join capture_test_ids i
  where (r.organization_id,r.worker_id,r.work_date,r.mode_version)=(i.other_org,i.other_worker,date '2026-09-10',72)),
  1::bigint,'separate scope has exactly its own day receipt');
-- Redundant child scope and revision lineage must agree with immutable
-- parents. Otherwise no receipt may misattribute a change to the wrong day.
select throws_ok($$insert into private.attendance_v2_manual_initial_reviews
  (source_revision,organization_id,employer_id,office_id,worker_id,work_date,mode_version,policy_version,
   view_grant_version,approve_grant_version,actor_id,request_id,actor_person_id,selection_revision,selection_head_version,state,decided_at)
select s.revision,i.org,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version,1,2,3,
  i.other_actor,pg_catalog.gen_random_uuid(),i.other_actor,4,5,'approved',pg_catalog.clock_timestamp()
  from private.attendance_v2_manual_initial_submissions s join capture_test_ids i on s.organization_id=i.other_org$$,
  '23514','attendance change source scope mismatch','manual initial review cannot contradict immutable parent scope');

select throws_ok($$insert into private.attendance_v2_manual_revision_events
  (initial_revision,initial_review_version,previous_version,organization_id,actor_id,request_id,action,mode_version,policy_version,actor_scope,recorded_at)
select r.initial_revision,r.initial_review_version,r.version,i.other_org,i.other_actor,pg_catalog.gen_random_uuid(),
  'approve',r.mode_version,1,'{}'::jsonb,pg_catalog.clock_timestamp()
  from private.attendance_v2_manual_revision_events r join capture_test_ids i on r.organization_id=i.org
  order by r.version desc limit 1$$,'23514','attendance change source scope mismatch','manual revision cannot change organization at same root');
select throws_ok($$insert into private.attendance_v2_manual_revision_events
  (initial_revision,initial_review_version,previous_version,organization_id,actor_id,request_id,action,mode_version,policy_version,actor_scope,recorded_at)
select r.initial_revision,r.initial_review_version,r.version,r.organization_id,i.other_actor,pg_catalog.gen_random_uuid(),
  'approve',r.mode_version+1,1,'{}'::jsonb,pg_catalog.clock_timestamp()
  from private.attendance_v2_manual_revision_events r join capture_test_ids i on r.organization_id=i.org
  order by r.version desc limit 1$$,'23514','attendance change source scope mismatch','manual revision cannot reinterpret mode generation');

insert into private.attendance_v2_manual_initial_reviews
  (source_revision,organization_id,employer_id,office_id,worker_id,work_date,mode_version,policy_version,
   view_grant_version,approve_grant_version,actor_id,request_id,actor_person_id,selection_revision,selection_head_version,state,decided_at)
select s.revision,s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version,1,2,3,
  i.other_actor,pg_catalog.gen_random_uuid(),i.other_actor,4,5,'approved',pg_catalog.clock_timestamp()
  from private.attendance_v2_manual_initial_submissions s join capture_test_ids i on s.organization_id=i.other_org;

select throws_ok($$insert into private.attendance_v2_manual_revision_events
  (initial_revision,initial_review_version,previous_version,organization_id,actor_id,request_id,action,mode_version,policy_version,actor_scope,recorded_at)
select r.initial_revision,a.version,r.version,r.organization_id,i.other_actor,pg_catalog.gen_random_uuid(),
  'approve',r.mode_version,1,'{}'::jsonb,pg_catalog.clock_timestamp()
  from private.attendance_v2_manual_revision_events r join capture_test_ids i on r.organization_id=i.org
  join private.attendance_v2_manual_initial_reviews a on a.organization_id=i.other_org
  order by r.version desc limit 1$$,'23514','attendance change source scope mismatch','unrelated initial review cannot be represented as this revision');
select throws_ok($$insert into private.attendance_v2_manual_revision_events
  (initial_revision,initial_review_version,previous_version,organization_id,actor_id,request_id,action,mode_version,policy_version,actor_scope,recorded_at)
select a.source_revision,a.version,r.version,a.organization_id,i.other_actor,pg_catalog.gen_random_uuid(),
  'approve',a.mode_version,1,'{}'::jsonb,pg_catalog.clock_timestamp()
  from private.attendance_v2_manual_revision_events r join capture_test_ids i on r.organization_id=i.org
  join private.attendance_v2_manual_initial_reviews a on a.organization_id=i.other_org
  order by r.version desc limit 1$$,'23514','attendance change source scope mismatch','unrelated previous revision cannot be represented as this root');

select throws_ok($$insert into private.attendance_v2_visit_duty_declarations
  (request_id,organization_id,employer_id,office_id,worker_id,subject_person_id,actor_id,work_date,mode_version,
   assignment_version,employment_version,binding_version,view_grant_version,submit_grant_version,evidence_pins,
   source_pin,source_observed,previous_id,duty_kind,intervals,complete,revision_reason,recorded_at)
select pg_catalog.gen_random_uuid(),other_org,employer,office,other_worker,own_actor,own_actor,date '2026-09-12',72,
  1,2,3,4,5,'{}'::jsonb,repeat('d',64),true,next_visit_id,'work','[]'::jsonb,true,'correction',pg_catalog.clock_timestamp()
  from capture_test_ids$$,'23514','attendance change source scope mismatch','visit successor cannot silently lose old subject and day scope');

insert into private.attendance_v2_visit_duty_declarations
  (request_id,organization_id,employer_id,office_id,worker_id,subject_person_id,actor_id,work_date,mode_version,
   assignment_version,employment_version,binding_version,view_grant_version,submit_grant_version,evidence_pins,
   source_pin,source_observed,duty_kind,intervals,complete,revision_reason,recorded_at)
select pg_catalog.gen_random_uuid(),other_org,employer,office,other_worker,own_actor,own_actor,date '2026-09-12',72,
  1,2,3,4,5,'{}'::jsonb,repeat('d',64),true,'work','[]'::jsonb,true,'initial',pg_catalog.clock_timestamp() from capture_test_ids;

select throws_ok($$insert into private.attendance_v2_visit_duty_reviews
  (declaration_id,request_id,organization_id,actor_id,reviewer_person_id,confirm_grant_version,evidence_pins,source_pin,outcome,recorded_at)
select d.declaration_id,pg_catalog.gen_random_uuid(),i.org,i.other_actor,i.other_actor,6,'{}'::jsonb,repeat('d',64),
  'confirmed',pg_catalog.clock_timestamp() from private.attendance_v2_visit_duty_declarations d
  join capture_test_ids i on d.organization_id=i.other_org$$,'23514','attendance change source scope mismatch',
  'visit review cannot contradict declaration organization');

select set_eq($$select * from private.attendance_v2_actual_change_receipts where organization_id=(select org from capture_test_ids)$$,
  $$select * from capture_original$$,'other scope does not change previously captured scope');

-- A contradictory durable receipt is an integrity failure, not permission
-- for the existing source writer to commit with missing/incorrect capture.
create temporary table capture_collision as
  select pg_catalog.nextval('private.attendance_v2_gate_version'::regclass) revision;
do $$ begin
  perform private.attendance_v2_capture_actual_change('manual-initial',v.revision::text,i.org,i.employer,
    i.office,i.other_worker,date '2026-09-11',71) from capture_collision v cross join capture_test_ids i;
end $$;
select throws_ok($$insert into private.attendance_v2_manual_initial_submissions
  (revision,request_id,organization_id,employer_id,office_id,worker_id,actor_id,legacy_staff_id,work_date,mode_version,
   grant_version,binding_version,office_binding_version,selection_revision,selection_head_version,person_pins,
   intervals,provisional_worked_seconds,confirmed_by_subject_at)
select v.revision,pg_catalog.gen_random_uuid(),i.org,i.employer,i.office,i.worker,i.own_actor,i.legacy_staff,
  date '2026-09-11',71,1,2,3,4,5,'{}'::jsonb,'[]'::jsonb,3600,pg_catalog.clock_timestamp()
  from capture_collision v cross join capture_test_ids i$$,'23514','attendance change receipt scope mismatch',
  'contradictory existing receipt rejects source statement, never silently loses capture');
select is((select count(*) from private.attendance_v2_manual_initial_submissions s
  where s.revision=(select revision from capture_collision)),0::bigint,'failed source insert is rolled back');
select throws_ok($$update private.attendance_v2_actual_change_receipts set mode_version=2
  where organization_id=(select org from capture_test_ids)$$,'55000','attendance privilege evidence is append-only','receipt update denied');
select throws_ok($$delete from private.attendance_v2_actual_change_receipts where organization_id=(select org from capture_test_ids)$$,
  '55000','attendance privilege evidence is append-only','receipt delete denied');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where has_table_privilege(r.role_name,'private.attendance_v2_workflow_receipts',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')), 'workflow receipt links are private');
select throws_ok($$truncate private.attendance_v2_actual_change_receipts$$,'0A000',
  'cannot truncate a table referenced in a foreign key constraint','receipt parent protected by links');
select throws_ok($$truncate private.attendance_v2_actual_change_receipts,private.attendance_v2_workflow_receipts$$,'55000','attendance privilege evidence is append-only',
  'receipt truncate denied');
select is((select count(*) from public.audit_events),(select n from capture_baseline),
  'internal derived receipt adds no duplicate audit or business audit mutation');

select * from finish();
rollback;
