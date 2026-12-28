-- #291. Exercise the immutable #390/#480/#600 ledger and structural path.
-- No mock grants or positive authorization. The real #490 grant replay and
-- Web reopen/reseal are exercised separately with authenticated users.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(56);
select ok((select count(*)=4 and bool_and(not p.prosecdef and p.provolatile='s'
  and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
  and not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
    where has_function_privilege(r.actor,p.oid,'EXECUTE')))
  from pg_proc p where p.pronamespace='private'::regnamespace and p.proname in
    ('attendance_v2_visit_return_chain','attendance_v2_visit_returned_reseal_matches',
     'attendance_v2_visit_successor_path','attendance_v2_visit_successor_grants')),
  'intermediate receipts and grant replay have no public execution');

create function pg_temp.k(i int) returns uuid language sql immutable as $$
  select ('63000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
insert into private.attendance_v2_identity_employers
values(pg_temp.k(2),now()-interval '2 days',now()-interval '1 day',pg_temp.k(5),pg_temp.k(20));

create function pg_temp.seed_visit(n int,scenario text) returns bigint[] language plpgsql as $$
declare
  prior uuid; id uuid; rev bigint; chain bigint[]:=array[]::bigint[]; mid boolean; remand boolean; empty_day boolean;
  last_step int:=case scenario when 'direct' then 2 when 'twice' then 4 else 3 end;
  at_time timestamptz; pin text; evidence jsonb;
begin
  for i in 1..last_step loop
    mid:=i>1 and i<last_step;
    remand:=(mid and scenario<>'other-confirmed') or (i=last_step and scenario='unconfirmed-final');
    empty_day:=i=last_step and scenario='zero';
    at_time:=timestamptz '2026-10-01 12:00+09'+i*interval '1 minute';
    pin:=repeat(case when mid and scenario='different-source' then 'b' else 'a' end,64);
    evidence:=case when mid and scenario='different-pins' then '{"assignment":9}'::jsonb else '{"assignment":1}'::jsonb end;
    insert into private.attendance_v2_visit_duty_declarations
      (request_id,organization_id,employer_id,office_id,worker_id,subject_person_id,actor_id,work_date,mode_version,
       assignment_version,employment_version,binding_version,view_grant_version,submit_grant_version,evidence_pins,
       source_pin,source_observed,previous_id,duty_kind,intervals,complete,revision_reason,recorded_at)
    values(gen_random_uuid(),pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(4),
      pg_temp.k(case when mid and scenario='different-person' then 15 else 5 end),
      pg_temp.k(case when mid and scenario='different-account' then 16 else 6 end),
      date '2026-08-01'+n,1,case when mid and scenario='different-assignment' then 11 else 1 end,
      case when mid and scenario='different-employment' then 12 else 2 end,
      case when mid and scenario='different-binding' then 13 else 3 end,4,5,evidence,pin,
      not(mid and scenario='partial'),prior,case when empty_day then 'no-work' else 'work' end,
      case when empty_day or (mid and scenario='malformed') then '[]'::jsonb
        else jsonb_build_array(jsonb_build_object('kind','work','category','internal',
          'startSecond',36000,'endSecond',36000+i*3600)) end,
      not ((mid and scenario='twice') or (i=last_step and scenario='incomplete-final')),
      case when prior is null then 'initial' else 'correction' end,
      at_time-case when mid and scenario='early-correction' then interval '40 seconds' else interval '0' end)
      returning declaration_id,revision into id,rev;
    chain:=array_append(chain,rev);
    prior:=id;
    if mid and scenario='unreviewed' then continue; end if;
    insert into private.attendance_v2_visit_duty_reviews
      (declaration_id,request_id,organization_id,actor_id,reviewer_person_id,confirm_grant_version,
       evidence_pins,source_pin,outcome,reason,recorded_at)
    values(id,gen_random_uuid(),pg_temp.k(1),pg_temp.k(case when mid and scenario='self-account' then 6 else 7 end),
      pg_temp.k(case when mid and scenario='self-person' then 5 else 8 end),8,
      case when mid and scenario='different-review-pins' then '{}'::jsonb else evidence end,
      case when mid and scenario='source-changed' then repeat('c',64) else pin end,
      case when remand then 'returned' else 'confirmed' end,
      case when remand then case scenario when 'source-changed' then 'source-changed'
        when 'twice' then 'incomplete' else 'classification-unclear' end end,
      at_time+case when mid and scenario='late-return' then interval '70 seconds'
        when mid and scenario='early-review' then interval '-1 second' else interval '10 seconds' end);
  end loop;
  return chain;
end $$;

create temporary table paths as
select scenario,pg_temp.seed_visit(n::int,scenario) v,
  timestamptz '2026-10-01 12:01:30+09' sealed,timestamptz '2026-10-01 12:05+09' observed
from unnest(array[
  'returned','twice','zero','direct',
  'unreviewed','other-confirmed','source-changed','different-source',
  'partial','self-account','self-person','different-person',
  'different-account','different-binding','different-assignment','different-employment',
  'different-pins','different-review-pins','late-return','early-review',
  'early-correction','incomplete-final','malformed','unconfirmed-final'
]) with ordinality x(scenario,n);
select is(private.attendance_v2_visit_return_chain(v[1],v[cardinality(v)],sealed,observed),
  case when scenario in ('returned','twice','zero') then v end,'return path: '||scenario)
from paths order by scenario;
-- #720. Before the first changed-source submission, a complete prefix
-- may end on a return or on exactly one independent confirmation.
-- It must not hide any missing or conflicting predecessor.
select is(private.attendance_v2_visit_successor_path(v[1],v[cardinality(v)],sealed,observed,repeat('b',64)),
  case when scenario in ('returned','twice','zero','direct','unconfirmed-final') then v end,
  'prefix before observed change: '||scenario)
from paths order by scenario;
select is(private.attendance_v2_visit_returned_reseal_matches(v[1],v[3],sealed,observed),false,
  'a complete chain cannot substitute for actual protected grants') from paths where scenario='returned';
select is(private.attendance_v2_visit_return_chain(v[1],v[3],sealed-interval '30 seconds',observed),null::bigint[],
  'old confirmation after the alleged seal') from paths where scenario='returned';
select is(private.attendance_v2_visit_return_chain(v[1],v[3],sealed,observed-interval '2 minutes'),null::bigint[],
  'approval has not yet occurred') from paths where scenario='returned';
select is(private.attendance_v2_visit_return_chain(v[1],v[3],sealed,observed),null::bigint[],
  'cannot select an intermediate revision as current') from paths where scenario='twice';
select is(private.attendance_v2_visit_return_chain(v[1],v[3],sealed,observed),null::bigint[],
  'a seal from a different work date cannot supply the predecessor')
from (select array[a.v[1],b.v[2],b.v[3]] v,a.sealed,a.observed from paths a cross join paths b
  where a.scenario='returned' and b.scenario='zero') x;
select is(private.attendance_v2_visit_returned_reseal_matches(null,null,null,null),false,
  'missing evidence cannot establish an indirect connection');
select is(private.attendance_v2_visit_return_chain(v[1],v[3],sealed,'infinity'),null::bigint[],
  'unbounded as-of time is not a valid observation') from paths where scenario='returned';
select * from finish();
rollback;
