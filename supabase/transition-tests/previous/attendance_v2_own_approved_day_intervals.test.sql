begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(13);

select ok(pg_catalog.has_function_privilege('authenticated',
  'public.read_attendance_v2_own_approved_day_intervals(uuid,date,bigint,bigint)','execute')
  and not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(name) where
    pg_catalog.has_function_privilege(r.name,'public.read_attendance_v2_own_approved_day_intervals(uuid,date,bigint,bigint)','execute')),
  'the application entry is current browser only');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(name)
  cross join (values ('private.attendance_v2_own_approved_interval_projection(date,integer,jsonb)'),
    ('private.attendance_v2_own_approved_intervals_sample(uuid,date,timestamptz,jsonb)')) f(sig) where
    pg_catalog.has_function_privilege(r.name,f.sig,'execute')), 'app roles cannot choose private scope or time');
select is(public.read_attendance_v2_own_approved_day_intervals('a292b000-0000-4000-8000-000000000001',date '2026-06-01',1,2),
  null::jsonb,'no authenticated worker delegates no observation');
select is(public.read_attendance_v2_own_approved_day_intervals(null,date '2026-06-01',1,2),null::jsonb,'missing current workspace is denied');
select is(public.read_attendance_v2_own_approved_day_intervals('a292b000-0000-4000-8000-000000000001',date '2026-06-01',1,null),
  null::jsonb,'no inferred grant');

create temporary view manual_intervals_test as
with day as (select extract(epoch from timestamp '2026-06-01 00:00:00' at time zone 'Asia/Tokyo')::bigint as start_sec)
select start_sec,jsonb_build_array(jsonb_build_object('kind','work','startSecond',start_sec+32400,'endSecond',start_sec+43200),
  jsonb_build_object('kind','break','startSecond',start_sec+43200,'endSecond',start_sec+46800),
  jsonb_build_object('kind','work','startSecond',start_sec+46800,'endSecond',start_sec+61200)) as intervals
from day;

select is((select private.attendance_v2_own_approved_interval_projection(date '2026-06-01',25200,intervals)
  from manual_intervals_test),
  '[{"kind":"work","startSecond":32400,"endSecond":43200},{"kind":"break","startSecond":43200,"endSecond":46800},{"kind":"work","startSecond":46800,"endSecond":61200}]'::jsonb,
  'previously validated exact work and breaks become relative JST seconds');
select is((select private.attendance_v2_own_approved_interval_projection(date '2026-06-02',25200,intervals)
  from manual_intervals_test),null::jsonb,'another date cannot show historic intervals');
select is((select private.attendance_v2_own_approved_interval_projection(date '2026-06-01',25201,intervals)
  from manual_intervals_test),null::jsonb,'duration drift is held and never rounded');
select is((select private.attendance_v2_own_approved_interval_projection(date '2026-06-01',25200,intervals - 1)
  from manual_intervals_test),null::jsonb,'absence of an explicit break is not inferred from a gap');
select is((select private.attendance_v2_own_approved_interval_projection(date '2026-06-01',25200,
  jsonb_set(intervals,'{1,startSecond}',to_jsonb(start_sec+43199))) from manual_intervals_test),
  null::jsonb,'overlap does not credit work or break');
select is((select private.attendance_v2_own_approved_interval_projection(date '2026-06-01',50400,
  jsonb_set(intervals,'{2,endSecond}',to_jsonb(start_sec+86400))) #>> '{2,endSecond}' from manual_intervals_test),
  '86400','24:00 is the end of the same day, not a cross-day split');
select is((select private.attendance_v2_own_approved_interval_projection(date '2026-06-01',50401,
  jsonb_set(intervals,'{2,endSecond}',to_jsonb(start_sec+86401))) from manual_intervals_test),
  null::jsonb,'cross-day interval is not clipped or asserted approved');
select is((select private.attendance_v2_own_approved_interval_projection(date '2026-06-01',25200,
  jsonb_set(intervals,'{1,caseId}','"private"'::jsonb)) from manual_intervals_test),
  null::jsonb,'do not accept an unrecognized wire field');

select * from finish();
rollback;
