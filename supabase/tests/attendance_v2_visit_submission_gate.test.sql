begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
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
  values(pg_temp.k(i),pg_temp.k(i+500),pg_temp.k(org),pg_temp.k(employer),pg_temp.k(office),pg_temp.k(worker),
    pg_temp.k(5),pg_temp.k(6),d,pg_temp.epoch()+mode_offset,1,2,3,4,5,'{}',pin,observed,pg_temp.k(prior),
    case when i in (102,104,115) then 'work' else 'no-work' end,
    case when i in (102,104,115) then '[{"kind":"work","category":"internal","startSecond":36000,"endSecond":39600}]'::jsonb else '[]'::jsonb end,
    i<>115 and current_setting('qa.changed',true) is distinct from 'yes',case when prior is null then 'initial' else 'correction' end,clock_timestamp())
$$;
create function pg_temp.review_visit(i int,decision text) returns void language sql as $$
  insert into private.attendance_v2_visit_duty_reviews(declaration_id,request_id,organization_id,actor_id,reviewer_person_id,
    confirm_grant_version,evidence_pins,source_pin,outcome,reason,recorded_at)
  select declaration_id,gen_random_uuid(),organization_id,pg_temp.k(7),pg_temp.k(8),8,'{}',source_pin,decision,
    case when decision='returned' then 'incomplete' end,clock_timestamp()
  from private.attendance_v2_visit_duty_declarations where declaration_id=pg_temp.k(i)
$$;
insert into auth.users(id,aud,role,created_at,updated_at) values(pg_temp.k(6),'authenticated','authenticated',now(),now());
create function pg_temp.gate(state text,req int default null,reason int default null,reviewer int default 8)
returns void language sql as $$
 insert into private.attendance_v2_visit_submission_gates(organization_id,employer_id,office_id,worker_id,work_date,
  mode_version,basis_id,reviewer_person_id,disposition,source_pin,request_id,reason_id,expires_at,approved_submission)
 values(pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(4),'2026-08-02',pg_temp.epoch(),gen_random_uuid(),
  pg_temp.k(reviewer),state,repeat('1',64),pg_temp.k(req),pg_temp.k(reason),case when req is not null then now()+interval '1 hour' end,
  case when req is not null then jsonb_build_object('actor',pg_temp.k(6),'subject',pg_temp.k(5),'previous',pg_temp.k(101),
  'kind','work','intervals','[{"kind":"work","category":"internal","startSecond":36000,"endSecond":39600}]'::jsonb,
  'complete',true,'grant',5) end)
$$;
select plan(12);
select ok(not exists(select from (values('anon'),('authenticated'),('service_role'),('mcp_import')) x(r)
 where has_table_privilege(r,'private.attendance_v2_visit_submission_gates','select,insert,update,delete,truncate')
 or has_function_privilege(r,'private.attendance_v2_guard_visit_submission()','execute')),'no runtime grants');
select pg_temp.gate('pending');
select lives_ok($$select pg_temp.declare_visit(101,'2026-08-02')$$,'standard declaration is allowed');
select throws_ok($$select pg_temp.review_visit(101,'confirmed')$$,'23514',null,'confirmation held');
select pg_temp.gate('restrict');
select throws_ok($$select pg_temp.declare_visit(102,'2026-08-02',101)$$,'23514',null,'restriction');
select throws_ok($$select pg_temp.gate('exception',602)$$,'23514',null,'reason required');
select pg_temp.gate('exception',604,33,5);
select throws_ok($$select pg_temp.declare_visit(104,'2026-08-02',101)$$,'23514',null,'no self exception');
select pg_temp.gate('exception',602,34);
select throws_ok($$select pg_temp.declare_visit(103,'2026-08-02',101)$$,'23514',null,'wrong request');
set local qa.changed='yes';
select throws_ok($$select pg_temp.declare_visit(102,'2026-08-02',101)$$,'23514',null,'same request with changed payload');
set local qa.changed='no';
select lives_ok($$select pg_temp.declare_visit(102,'2026-08-02',101)$$,'exception is for submission only');
select throws_ok($$select pg_temp.review_visit(102,'confirmed')$$,'23514',null,'exception cannot confirm');
select pg_temp.gate('resolved');
select lives_ok($$select pg_temp.review_visit(102,'confirmed')$$,'confirmed after resolution');
select is((select count(*) from public.audit_events where action_type='attendance_v2.visit_gate.exception_submitted'
 and organization_id=pg_temp.k(1)),1::bigint,'exception audited once');
select * from finish();
rollback;
