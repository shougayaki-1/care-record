begin;
select plan(28);

-- ACL assertions exercise actual database objects. Synthetic calculation
-- inputs below test the numerical contract, not authorized attendance.
select ok(not exists(select 1 from pg_class c cross join unnest(array['anon','authenticated','service_role','mcp_import']) a(r)
 where c.relnamespace='private'::regnamespace and c.relname like 'attendance_v2_payroll_verification%' and c.relkind='r'
 and (not c.relrowsecurity or not c.relforcerowsecurity or has_table_privilege(a.r,c.oid,'select,insert,update,delete,truncate'))),
 'all verification history has forced RLS and no runtime DML');
select ok(not exists(select 1 from pg_proc f cross join unnest(array['anon','authenticated','service_role','mcp_import']) a(r)
 where f.pronamespace='private'::regnamespace and
 (f.proname like '%attendance_v2_verification_%' or f.proname like '%attendance_v2_verify_payroll_%'
  or f.proname like '%attendance_v2_payroll_verification%' or f.proname='attendance_v2_guard_legacy_payroll_verification')
 and has_function_privilege(a.r,f.oid,'execute')), 'no runtime role can admit or calculate an arbitrary packet');
select ok(not exists(select 1 from pg_proc f cross join unnest(array['anon','authenticated','service_role','mcp_import']) a(r)
 where f.oid in ('public.read_attendance_v2_payroll_verification(uuid,uuid)'::regprocedure,
 'public.apply_attendance_v2_payroll_verification(uuid,uuid,text,text,uuid,text)'::regprocedure)
 and (has_function_privilege(a.r,f.oid,'execute')<>(a.r='authenticated') or not f.prosecdef or not exists(
   select 1 from unnest(f.proconfig) p(config) where p.config in ('search_path=""','search_path=')))),
 'only authenticated sessions can enter the two fixed-path RPCs');
select is(public.read_attendance_v2_payroll_verification(gen_random_uuid(),gen_random_uuid()),
 '{"status":"denied"}'::jsonb,'no unauthenticated read');
select is(public.apply_attendance_v2_payroll_verification(gen_random_uuid(),gen_random_uuid(),'issue',repeat('a',64),gen_random_uuid(),''),
 '{"status":"held"}'::jsonb,'no unauthenticated issuance');
select is(private.admit_attendance_v2_payroll_verification(gen_random_uuid(),gen_random_uuid(),null,
 array[gen_random_uuid()],gen_random_uuid(),gen_random_uuid(),repeat('b',64),clock_timestamp()+interval '5 minutes'),
 null::uuid,'a missing approved value cannot initialize a source');
select is(private.attendance_v2_verification_evidence_distinct(array['00000000-0000-4000-8000-000000000001'::uuid,
 '00000000-0000-4000-8000-000000000001'::uuid]),false,'two independent materials cannot be aliases');

-- December 2026, Sunday weeks, full November 29 to January 3 window.
-- Day numbers => local second boundaries alternating confirmed work/break.
create function pg_temp.payroll_frame(entries jsonb) returns jsonb language plpgsql as $$
declare
  d date; midnight bigint; times jsonb; work integer; total integer:=0; interval_list jsonb; duties jsonb;
  actual jsonb:='[]'; external_days jsonb:='[]'; calendar_days jsonb:='[]';
begin
  for idx in 0..34 loop
    d:='2026-11-29'::date+idx;
    midnight:=extract(epoch from d::timestamp at time zone 'Asia/Tokyo')::bigint;
    times:=case when d between '2026-12-01' and '2026-12-31' then entries->extract(day from d)::integer::text end;
    work:=0; interval_list:='[]'; duties:='[]';
    if times is not null then
      for i in 0..(jsonb_array_length(times)-2) loop
        interval_list:=interval_list||jsonb_build_object('kind',case when i%2=0 then 'confirmed-attendance' else 'confirmed-break' end,
          'startSecond',midnight+(times->>i)::integer,'endSecond',midnight+(times->>(i+1))::integer);
        if i%2=0 then work:=work+(times->>(i+1))::integer-(times->>i)::integer; end if;
      end loop;
      total:=total+work;
      duties:=jsonb_build_array(jsonb_build_object('span',jsonb_build_object('startSecond',midnight+(times->>0)::integer,
        'endSecond',midnight+(times->>-1)::integer),'evidence',interval_list));
    end if;
    actual:=actual||jsonb_build_object('workDate',d,'sourceKind',case when times is null then 'confirmed-nonwork' else 'manual' end,
      'workedSeconds',work,'explicitNonwork',times is null,'duties',duties);
    external_days:=external_days||jsonb_build_object('workDate',d,'kind','no-external-work');
    calendar_days:=calendar_days||jsonb_build_object('dateJst',d,'statutoryHoliday',idx%7=0,'scheduledHoliday',idx%7=6);
  end loop;
  return jsonb_build_object('periodStart','2026-12-01','periodEndExclusive','2027-01-01','sealedWorkedSeconds',total,
    'rule','{"regime":"ordinary","ruleVersion":1,"dailyLimitSeconds":28800,"weekStartsOn":0,"weeklyLimitSeconds":144000,
      "nightWindow":{"startSecond":79200,"endSecond":18000},"monthlyOvertimePeriod":{"startDay":1}}'::jsonb,
    'calendar',jsonb_build_object('scope','{"ruleRevision":"1"}'::jsonb,'state','approved','adjustments','[]'::jsonb,'days',calendar_days),
    'window',jsonb_build_object('startSecond',extract(epoch from '2026-11-29 00:00:00+09'::timestamptz)::bigint,
      'endSecond',extract(epoch from '2027-01-03 00:00:00+09'::timestamptz)::bigint),
    'actualDays',actual,'externalDays',external_days);
end $$;
create function pg_temp.payroll_money() returns jsonb language sql as $$
 select '{"sourceKind":"internal","sourceFamily":"legacy-manual","hourlyYen":"1600","roundingMode":"none",
 "statutory":[{"category":"ordinary-overtime","requiredBps":2500,"proposedBps":2500},
 {"category":"over60","requiredBps":5000,"proposedBps":5000},{"category":"holiday","requiredBps":3500,"proposedBps":3500},
 {"category":"night","requiredBps":2500,"proposedBps":2500}],"allowances":[],"expenses":[]}'::jsonb
$$;
create function pg_temp.payroll_check(entries jsonb) returns jsonb language sql as $$
 select private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame(entries),pg_temp.payroll_money())
$$;

select ok(pg_temp.payroll_check('{"14":[32400,43200,46800,64800]}') @>
 '{"workedSeconds":28800,"dailySeconds":0,"nightSeconds":0,"grossYen":12800}','T08 excludes confirmed break');
select ok(pg_temp.payroll_check('{"14":[46800,61200,64800,86400]}') @>
 '{"workedSeconds":36000,"dailySeconds":7200,"nightSeconds":7200,"overtimeNightSeconds":7200,"grossYen":17600}',
 'T29 daily overtime and night overlap');
select ok(pg_temp.payroll_check('{"13":[32400,43200,46800,68400]}') @>
 '{"dailySeconds":0,"holidaySeconds":32400,"grossYen":19440}','T30 statutory holiday does not consume daily overtime');
select ok(pg_temp.payroll_check('{"13":[72000,86400]}') @>
 '{"workedSeconds":14400,"holidayNightSeconds":7200,"holidaySeconds":14400,"grossYen":9440}','T31 statutory holiday + night');
select ok(pg_temp.payroll_check((select jsonb_object_agg(i,'[32400,43200,46800,64800]'::jsonb) from generate_series(13,18) i)) @>
 '{"workedSeconds":172800,"additionalWeeklySeconds":0,"holidaySeconds":28800,"grossYen":81280}','T32 H excluded from week');
select ok(pg_temp.payroll_check((select jsonb_object_agg(i,'[32400,43200,46800,64800]'::jsonb) from generate_series(14,19) i)) @>
 '{"workedSeconds":172800,"additionalWeeklySeconds":28800,"holidaySeconds":0,"grossYen":80000}','T33 scheduled day off counts toward week');
create function pg_temp.long_days() returns jsonb language sql as $$
 select jsonb_object_agg(i,'[25200,75600]'::jsonb)||'{"14":[32400,68400]}' from generate_series(1,11) i where i<>6
$$;
select ok(pg_temp.payroll_check(pg_temp.long_days()) @>
 '{"workedSeconds":540000,"dailySeconds":223200,"additionalWeeklySeconds":0,"over60Seconds":7200,"grossYen":265600}',
 'T54 exact tail after 60 hours, no weekly double count');
select ok(pg_temp.payroll_check(pg_temp.long_days()||'{"6":[32400,43200,46800,64800],"11":[25200,73800]}') @>
 '{"workedSeconds":567000,"dailySeconds":221400,"additionalWeeklySeconds":0,"holidaySeconds":28800,"over60Seconds":5400,"grossYen":281680}',
 'R07 excludes holiday in previous week from statutory-overtime threshold');
select is(pg_temp.payroll_check('{"14":[32400,32401]}'),null::jsonb,'fractional final yen never rounded');
select is(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{"14":[32400,61200]}'),
 pg_temp.payroll_money()||'{"roundingMode":"documented-final-held"}'),null::jsonb,'unimplemented rounding blocked');
select is(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{"14":[32400,61200]}'),
 pg_temp.payroll_money()||'{"sourceKind":"external-confirmed"}'),null::jsonb,'no internal result for external source');
select is(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{"14":[32400,61200]}')#-'{externalDays,0}',
 pg_temp.payroll_money()),null::jsonb,'missing adjacent external coverage is not zero');
select is(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{"14":[32400,61200]}')||'{"sealedWorkedSeconds":28801}',
 pg_temp.payroll_money()),null::jsonb,'mismatched current seal');
select is(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{"14":[32400,61200]}'),
 jsonb_set(pg_temp.payroll_money(),'{statutory,0,requiredBps}','2499')),null::jsonb,'unexpected required basis');
select is(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{"14":[32400,64800]}'),
 jsonb_set(pg_temp.payroll_money(),'{statutory,0,proposedBps}','0')),null::jsonb,'uncovered shortfall is held');

create function pg_temp.fixed_pay(allowances jsonb) returns jsonb language sql as $$
 select private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{"14":[32400,64800]}'),
  jsonb_set(pg_temp.payroll_money(),'{statutory,0,proposedBps}','0')||
    jsonb_build_object('allowances',allowances,'expenses','[{"amountYen":"500"}]'::jsonb))
$$;
create function pg_temp.credit() returns jsonb language sql as $$
 select '[{"amountYen":"1000","stackingMode":"coexist","stackingGroup":null,"creditCategory":"ordinary-overtime"}]'::jsonb
$$;
select ok(pg_temp.fixed_pay(pg_temp.credit()) @>
 '{"grossYen":15400,"allowanceYen":1000,"expenseYen":500,"selected":[true],
   "statutory":[{"requiredUnits":"14400000000","proposedUnits":"0","creditedUnits":"14400000000"}]}',
 'approved single credit capped, allowance paid once, expense separate');
select is(pg_temp.fixed_pay(jsonb_set(pg_temp.credit(),'{0,amountYen}','"399"')),null::jsonb,'a one yen shortfall is held');
select is(pg_temp.fixed_pay(pg_temp.credit()||pg_temp.credit()),null::jsonb,'ambiguous credits held');
create function pg_temp.alternative(yen text) returns jsonb language sql as $$
 select jsonb_build_array(jsonb_build_object('amountYen',yen,'stackingMode','max-fixed','stackingGroup',repeat('b',64),'creditCategory',null))
$$;
select ok(pg_temp.fixed_pay(pg_temp.credit()||pg_temp.alternative('400')||pg_temp.alternative('500')) @>
 '{"grossYen":15900,"selected":[true,false,true]}','only the single highest fixed item coexists');
select is(pg_temp.fixed_pay(pg_temp.credit()||pg_temp.alternative('500')||pg_temp.alternative('500')),null::jsonb,
 'same maximum is not approval of either item');
select ok(private.attendance_v2_verify_payroll_amount(
 jsonb_set(pg_temp.payroll_frame('{"14":[32400,61200]}'),'{actualDays,15,sourceKind}','"visit-duty"'),
 pg_temp.payroll_money()||'{"sourceFamily":"visit-included"}') @> '{"grossYen":12800}',
 'the amount kernel handles approved visit work in the exact source family');
select * from finish();
rollback;
