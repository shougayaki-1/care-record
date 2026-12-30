-- September 2027 needs Sunday 29 August through Saturday 2 October.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(12);

create function pg_temp.sample(days date[]) returns jsonb language sql immutable as $$
 select jsonb_build_object('periodStart','2027-09-01','periodEndExclusive','2027-10-01',
  'window',jsonb_build_object('startSecond',extract(epoch from timestamptz '2027-08-29 00:00:00+09')::bigint,
    'endSecond',extract(epoch from timestamptz '2027-10-03 00:00:00+09')::bigint),
  'sealVersion',527,'actualDays',jsonb_agg(jsonb_build_object(
    'workDate',d,'sourcePin',repeat(case when d=any(days) then 'b' else 'a' end,64)) order by d))
 from (select date '2027-08-29'+i as d from generate_series(0,34) i) x
$$;
create function pg_temp.compare_frame(f jsonb) returns jsonb language sql immutable as $$
 select private.attendance_v2_adjacent_changes(pg_temp.sample('{}'),f)
$$;
select is(pg_temp.compare_frame(pg_temp.sample('{}')),null::jsonb,'same seal without a source change cannot reopen verification');
select is(pg_temp.compare_frame(pg_temp.sample('{2027-08-29,2027-10-02}'))->'adjacentDays',
  '["2027-08-29","2027-10-02"]'::jsonb,'both boundary weeks belong to one September comparison');
select is(pg_temp.compare_frame(pg_temp.sample('{2027-10-01}'))->'adjacentDays',
  '["2027-10-01"]'::jsonb,'one approved change with equal totals has its own evidence');
select is(pg_temp.compare_frame(pg_temp.sample('{2027-09-01,2027-10-01}')),null::jsonb,'in-month change needs an authorized reseal');
select is(pg_temp.compare_frame(pg_temp.sample('{2027-09-30}')),null::jsonb,'last in-month day is not adjacent');
select is(pg_temp.compare_frame(pg_temp.sample('{2027-08-28,2027-10-03}')),null::jsonb,'window is half-open');
select is(pg_temp.compare_frame(pg_temp.sample('{2027-08-31}')#-'{actualDays,34}'),null::jsonb,'missing day is not zero');
select is(pg_temp.compare_frame(jsonb_set(pg_temp.sample('{2027-08-31}'),'{actualDays,1,workDate}','"2027-08-29"')),
 null::jsonb,'duplicate day is not complete');
select is(pg_temp.compare_frame(jsonb_set(pg_temp.sample('{2027-10-01}'),'{actualDays,33,sourcePin}','null')),
 null::jsonb,'missing source version held');
select is(pg_temp.compare_frame(jsonb_set(pg_temp.sample('{2027-10-01}'),'{sealVersion}','528')),
 null::jsonb,'a changed seal must follow the ordinary path');
select is(pg_temp.compare_frame(jsonb_set(pg_temp.sample('{2027-10-01}'),'{actualDays,0,workedSeconds}','1')),
 null::jsonb,'content change under the same pin is not accepted');
select isnt(pg_temp.compare_frame(pg_temp.sample('{2027-10-01}'))->>'adjacentPin',
 pg_temp.compare_frame(jsonb_set(pg_temp.sample('{2027-10-01}'),'{actualDays,33,sourcePin}',to_jsonb(repeat('c',64))))->>'adjacentPin',
 'same dates and totals with a later approval need a new comparison');
select * from finish();
rollback;
