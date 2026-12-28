-- #291. No production data, no synthetic privileges. The successful browser
-- route is exercised separately with real sessions and private issuances.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(10);
with rpc(name) as (values ('public.read_attendance_v2_own_manual_daily_comparison(uuid,date,bigint,bigint)'))
select ok(pg_catalog.has_function_privilege('authenticated',name,'EXECUTE')
  and not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(actor)
    where pg_catalog.has_function_privilege(r.actor,name,'EXECUTE'))
  and (select p.prosecdef and p.provolatile='v'
      and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
    from pg_catalog.pg_proc p where p.oid=name::regprocedure),
  'only the authenticated role can enter the fixed-path comparison boundary')
from rpc;
with helper(name) as (values
  ('private.attendance_v2_manual_comparable_day(date,jsonb,integer)'),
  ('private.attendance_v2_own_manual_daily_sample(uuid,date,timestamptz,jsonb)'))
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
    where pg_catalog.has_function_privilege(r.actor,name,'EXECUTE'))
  and (select not p.prosecdef from pg_catalog.pg_proc p where p.oid=name::regprocedure),
  name||' cannot be called directly to supply authority or retrieve internal evidence')
from helper;
select is(public.read_attendance_v2_own_manual_daily_comparison('29100000-0000-4000-8000-000000000001','2027-07-01',1,1),
  null::jsonb,'no browser session cannot discover a submission');
select pg_catalog.set_config('request.jwt.claims','{"role":"authenticated","sub":"29100000-0000-4000-8000-000000000002","session_id":"synthetic-without-authority"}',true);
select is(public.read_attendance_v2_own_manual_daily_comparison('29100000-0000-4000-8000-000000000001','2027-07-01',1,1),
  null::jsonb,'a supplied actor without independent view-own cannot obtain a day comparison');

with base as (
  select extract(epoch from timestamptz '2027-07-01 00:00:00+09')::bigint as s
), submitted as (
  select s,jsonb_build_array(
    jsonb_build_object('kind','work','startSecond',s+9*3600,'endSecond',s+14*3600),
    jsonb_build_object('kind','break','startSecond',s+14*3600,'endSecond',s+15*3600),
    jsonb_build_object('kind','work','startSecond',s+15*3600,'endSecond',s+20*3600)
  ) as segments from base
), corrected as (
  select s,segments,jsonb_set(segments,'{2,endSecond}',to_jsonb(s+19*3600)) as latest from submitted
)
select is(private.attendance_v2_manual_comparable_day('2027-07-01',intervals,seconds),expected,description)
from corrected cross join lateral (values
  (segments,36000,true,'T44/T45 count ten hours with an explicit break'),
  (latest,32400,true,'T46 accepts the corrected nine hours'),
  (latest,36000,false,'the previous seconds do not authenticate the correction'),
  (segments-1,36000,false,'do not infer a break from the gap'),
  (jsonb_set(segments,'{2,endSecond}',to_jsonb(s+24*3600)),50400,false,'hold a day touching midnight')
) t(intervals,seconds,expected,description);
select * from finish();
rollback;
