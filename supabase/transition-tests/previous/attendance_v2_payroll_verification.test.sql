begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(84);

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
select is(private.renew_attendance_v2_payroll_verification(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),
 gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),repeat('d',64),clock_timestamp()+interval '5 minutes'),
 null::uuid,'renewal cannot create a new calculation or bypass finalization');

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

-- #283. Use the full verification function, not a precomputed export row.
-- T02 uninterrupted vs T03 split at 14:00 with an explicit one-hour break.
select ok(pg_temp.payroll_check('{"14":[32400,68400]}') @>
 '{"workedSeconds":36000,"dailySeconds":7200,"additionalWeeklySeconds":0,"grossYen":16800}',
 'T02 one ten-hour work interval');
select ok(private.attendance_v2_verify_payroll_amount(
 jsonb_set(pg_temp.payroll_frame('{"14":[32400,50400,54000,72000]}'),'{actualDays,15,sourceKind}','"visit-duty"'),
 pg_temp.payroll_money()||'{"sourceFamily":"visit-included"}') @>
 '{"workedSeconds":36000,"dailySeconds":7200,"additionalWeeklySeconds":0,"grossYen":16800}',
 'T03 two five-hour intervals consume the daily excess just once');
select ok(pg_temp.payroll_check((select jsonb_object_agg(i,'[32400,43200,46800,64800]'::jsonb)
 ||'{"14":[32400,43200,46800,72000],"19":[32400,39600]}' from generate_series(15,18) i)) @>
 '{"workedSeconds":158400,"dailySeconds":7200,"additionalWeeklySeconds":7200,"grossYen":72000}',
 'T15 additional weekly excess excludes the Monday daily excess');
select ok(pg_temp.payroll_check((select jsonb_object_agg(i,'[32400,43200,46800,64800]'::jsonb)
 ||'{"18":[32400,39600],"19":[32400,43200,46800,72000]}' from generate_series(14,17) i)) @>
 '{"workedSeconds":158400,"dailySeconds":7200,"additionalWeeklySeconds":7200,"grossYen":72000}',
 'T16 Saturday contains both excesses but no repeated pay');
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
select ok(pg_temp.payroll_check((select jsonb_object_agg(i,'[32400,43200,46800,64800]'::jsonb)||'{"19":[32400,61200]}'
 from generate_series(14,18) i)) @>
 '{"workedSeconds":172800,"additionalWeeklySeconds":28800,"holidaySeconds":0,"grossYen":80000}','T33 scheduled day off counts toward week');
create function pg_temp.long_days() returns jsonb language sql as $$
 select jsonb_object_agg(i,'[25200,75600]'::jsonb)||'{"14":[32400,68400]}' from generate_series(1,11) i where i<>6
$$;
-- #301 contract dates filter the result, never the accrual window.
select is(private.attendance_v2_statement_period_seconds(pg_temp.payroll_frame(pg_temp.long_days()),'2026-12-01','2027-01-01'),
 private.attendance_v2_verify_payroll_seconds(pg_temp.payroll_frame(pg_temp.long_days())),'month contract and legacy time readers agree');
select ok(private.attendance_v2_statement_period_seconds(pg_temp.payroll_frame(pg_temp.long_days()),'2026-12-14','2026-12-15')
 @> '{"workedSeconds":36000,"dailySeconds":7200,"over60Seconds":7200}','carry-in through premium month for later pay-period day');
select ok(private.attendance_v2_statement_period_seconds(pg_temp.payroll_frame((select jsonb_object_agg(i,'[32400,61200]'::jsonb)
 from generate_series(14,19) i)),'2026-12-19','2026-12-20') @> '{"workedSeconds":28800,"additionalWeeklySeconds":28800}',
 'week accrues before contract boundary');
select is(private.attendance_v2_statement_period_seconds(jsonb_set(pg_temp.payroll_frame(pg_temp.long_days()),'{sealedWorkedSeconds}','36000'),
 '2026-12-14','2026-12-15'),null::jsonb,'partial contract cannot bypass entire native seal');
select is(private.attendance_v2_statement_period_seconds(pg_temp.payroll_frame('{}'),'2026-11-30','2026-12-15'),null::jsonb,
 'missing previous seal cannot be replaced with carry-in days');
select is(private.attendance_v2_statement_period_seconds(pg_temp.payroll_frame('{}'),pg_temp.payroll_frame('{}'),'2026-12-04','2026-12-11'),
 null::jsonb,'two references to the same seal are not adjacent');
-- Independently sealed totals. Only December 21 and January 3 fall
-- within the actual December 21 to January 20 employment pay period.
create function pg_temp.cross_month() returns table(a jsonb,b jsonb) language sql as $$
 with scope as (select '{"employerId":"company","workerId":"worker","ruleRevision":"1"}'::jsonb ids)
 select jsonb_set(pg_temp.payroll_frame('{"3":[32400,46800],"21":[32400,61200]}'),'{calendar,scope}',ids),
   jsonb_build_object('periodStart','2027-01-01','periodEndExclusive','2027-02-01','sealedWorkedSeconds',7200,
   'rule',pg_temp.payroll_frame('{}')->'rule',
   'calendar',jsonb_build_object('state','approved','scope',ids,'adjustments','[]'::jsonb,
       'days',jsonb_agg(jsonb_build_object('dateJst',d,'statutoryHoliday',i%7=0,'scheduledHoliday',i%7=6) order by i)),
   'window',jsonb_build_object('startSecond',min(epoch),'endSecond',max(epoch)+86400),
   'externalDays',jsonb_agg(jsonb_build_object('workDate',d,'kind','no-external-work') order by i),
   'actualDays',jsonb_agg(jsonb_build_object('workDate',d,'explicitNonwork',i<>7,'workedSeconds',case when i=7 then 7200 else 0 end,
     'sourceKind',case when i=7 then 'manual' else 'confirmed-nonwork' end,
     'duties',case when i=7 then jsonb_build_array(jsonb_build_object(
       'span',jsonb_build_object('startSecond',epoch+79200,'endSecond',epoch+86400),
       'evidence',jsonb_build_array(jsonb_build_object('kind','confirmed-attendance','startSecond',epoch+79200,'endSecond',epoch+86400))))
       else '[]'::jsonb end) order by i))
 from scope,generate_series(0,41) i,
   lateral (select '2026-12-27'::date+i d) j,
   lateral (select extract(epoch from d::timestamp at time zone 'Asia/Tokyo')::bigint epoch) k
 group by ids
$$;
select ok((select private.attendance_v2_statement_period_seconds(a,b,'2026-12-21','2027-01-21') from pg_temp.cross_month())
 @> '{"workedSeconds":36000,"holidaySeconds":7200,"nightSeconds":7200,"dailySeconds":0}',
 'cross-month pay period uses exactly its own seconds including night and holiday overlap');
select is((select private.attendance_v2_statement_period_seconds(a,jsonb_set(b,'{calendar,scope,workerId}','"different"'),
  '2026-12-21','2027-01-21') from pg_temp.cross_month()),null::jsonb,'adjacent months cannot combine workers');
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
select ok(pg_temp.payroll_check('{}') @> '{"workedSeconds":0,"grossYen":0}',
 'all explicit nonwork confirmations can result in zero after a correction');
select ok(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{}'),
 pg_temp.payroll_money()||jsonb_build_object('allowances',pg_temp.credit())) @>
 '{"workedSeconds":0,"grossYen":1000,"allowanceYen":1000}', 'a separately confirmed fixed item survives zero attendance');
select is(private.attendance_v2_verify_payroll_amount(
 jsonb_set(pg_temp.payroll_frame('{}'),'{actualDays,15,explicitNonwork}','false'),pg_temp.payroll_money()),
 null::jsonb,'an unconfirmed day must not produce zero');

-- Match the exact fixtures consumed by the web CSV verification.
select is(private.attendance_v2_verification_output(
 '{"template":"ordinary-calculation-nonpayment-v1","lineage":{"kind":"initial"},"amount":{"workedSeconds":36000,"grossYen":17540}}',
 'a0000000-0000-4000-8000-000000000006')->>'pin',
 'da553745a31bebc1dba9c58854c1dda4ed4ea37d43663b70a9139dffd4eb25ba','gross pin includes the issued record identifier');
select is(private.attendance_v2_verification_output(
 '{"template":"ordinary-adjustment-nonpayment-v1","lineage":{"kind":"adjustment","priorSeconds":3600,"priorGrossYen":2000,
 "priorRecordId":"a0000000-0000-4000-8000-000000000006","priorIssuanceId":"a0000000-0000-4000-8000-000000000008"},
 "amount":{"workedSeconds":0,"grossYen":0}}','a0000000-0000-4000-8000-000000000007'),
 '{"pin":"a1f0f4dfac5919589bff6c08bb362bb0544b44411b4ed0d587f70c075af651c4",
 "document":{"documentKind":"ordinary-adjustment-nonpayment-v1","priorRecordId":"a0000000-0000-4000-8000-000000000006",
 "revisedRecordId":"a0000000-0000-4000-8000-000000000007","workedSecondsDifference":-3600,"grossYenDifference":-2000}}'::jsonb,
 'adjustment pin includes both final records and both signed differences, even down to zero');
select is(private.attendance_v2_verification_output(
 '{"template":"ordinary-calculation-nonpayment-v1","lineage":{"kind":"adjustment"},"amount":{"workedSeconds":0,"grossYen":0}}',
 'a0000000-0000-4000-8000-000000000007'),null::jsonb,'issued predecessor cannot be replaced by another gross row');

-- #610 T03/T48, same final record and exact row as the TypeScript test.
-- Only the protected admission may opt a new gross calculation into v2.
select is(private.admit_attendance_v2_payroll_verification(gen_random_uuid(),gen_random_uuid(),null,
 array[gen_random_uuid()],gen_random_uuid(),gen_random_uuid(),repeat('c',64),clock_timestamp()+interval '5 minutes',
 'ordinary-calculation-nonpayment-v2'),null::uuid,'v2 still requires an independently selected value');
create function pg_temp.v2_snapshot(amount jsonb) returns jsonb language sql as $$
 select '{"template":"ordinary-calculation-nonpayment-v2","lineage":{"kind":"initial"},
          "frame":{"sealVersion":1},"value":{"closeResultVersion":1}}'::jsonb||jsonb_build_object('amount',amount)
$$;
create function pg_temp.v2_export(snapshot jsonb) returns jsonb language sql as $$
 select private.attendance_v2_verification_output(snapshot,'a0000000-0000-4000-8000-000000000006')
$$;
create function pg_temp.t03_snapshot() returns jsonb language sql as $$
 select pg_temp.v2_snapshot(private.attendance_v2_verify_payroll_amount(
   pg_temp.payroll_frame('{"14":[32400,50400,54000,72000]}'),
   pg_temp.payroll_money()||'{"allowances":[{"amountYen":"1000","stackingMode":"coexist","stackingGroup":null,"creditCategory":null}]}'::jsonb))
$$;
select is(private.attendance_v2_verification_export_summary(pg_temp.t03_snapshot()),
 '{"documentKind":"ordinary-calculation-nonpayment-v2","sealVersion":1,"overtimeSeconds":7200}'::jsonb,
 'read card binds seal and overtime but does not release a record ID');
select is(pg_temp.v2_export(pg_temp.t03_snapshot()),
 '{"pin":"a04bf6f6163ac9351b9fba9acc3b69b29f48da48bedb6255b307dc6e720b6987",
   "document":{"documentKind":"ordinary-calculation-nonpayment-v2","sealVersion":1,
     "recordId":"a0000000-0000-4000-8000-000000000006","workedSeconds":36000,"overtimeSeconds":7200,"grossYen":17800}}'::jsonb,
 'T48 final row uses T03 daily seconds exactly once, with the seal and final event');
select is(pg_temp.v2_export(pg_temp.v2_snapshot(pg_temp.payroll_check(pg_temp.long_days())))->'document'->'overtimeSeconds',
 '223200'::jsonb,'T54 does not add the 7200 seconds beyond 60 hours again');
select is(pg_temp.v2_export(pg_temp.v2_snapshot(pg_temp.payroll_check((
 select jsonb_object_agg(i,'[32400,43200,46800,64800]'::jsonb)
   ||'{"14":[32400,50400,54000,72000],"19":[32400,61200]}' from generate_series(15,18) i
 )))||'{"lineage":{"kind":"replacement","priorIssuanceId":null}}')->'document'->'overtimeSeconds',
 '36000'::jsonb,'unissued replacement combines two daily hours and eight additional weekly hours');
select is(pg_temp.v2_export(pg_temp.v2_snapshot(pg_temp.payroll_check('{}')))->'document'->'overtimeSeconds',
 '0'::jsonb,'confirmed zero overtime stays zero');
select ok(not exists(select 1 from (values
 ('{"lineage":{"kind":"adjustment"}}'::jsonb),
 ('{"lineage":{"kind":"replacement","priorIssuanceId":"a0000000-0000-4000-8000-000000000008"}}'),
 ('{"value":{"closeResultVersion":2}}'),('{"frame":{}}'),('{"template":"ordinary-calculation-nonpayment-v3"}')
 ) variants(patch) where pg_temp.v2_export(pg_temp.t03_snapshot()||patch) is not null),
 'no v2 gross after issuance, unknown template, missing or different seal');
select ok(not exists(select 1 from (values
 ('{"dailySeconds":null}'::jsonb),('{"dailySeconds":"7200"}'),('{"additionalWeeklySeconds":-1}'),
 ('{"additionalWeeklySeconds":28801}'),('{"over60Seconds":7201}')
 ) variants(patch) where pg_temp.v2_export(pg_temp.v2_snapshot((pg_temp.t03_snapshot()->'amount')||patch)) is not null),
 'absent, negative or inconsistent durations are not zero-filled');

-- #640. No caller-selected missing predecessor is an initial result.
-- A real issued chain is tested by the read-only populated regression.
select is(private.attendance_v2_verification_ancestors(null),array[]::uuid[],'initial case has no prior exemptions');
select is(private.attendance_v2_verification_ancestors(gen_random_uuid()),null::uuid[],'missing predecessor fails closed');
select is(private.attendance_v2_verification_reserved(gen_random_uuid(),gen_random_uuid(),'2026-12-01','2027-01-01',
 clock_timestamp(),null,gen_random_uuid()),true,'unknown predecessor cannot bypass the reservation');
select is(private.attendance_v2_verification_material_pins(gen_random_uuid(),gen_random_uuid()),null::jsonb,
 'no history material proof without both explicit receipts');
select is(private.attendance_v2_verification_lineage(null::private.attendance_v2_payroll_ordinary_value_offers,gen_random_uuid()),
 null::jsonb,'a missing verification cannot be treated as an unissued replacement');
select is(private.attendance_v2_verification_issued_step(null::private.attendance_v2_payroll_verifications,
 null::private.attendance_v2_payroll_ordinary_value_offers,pg_temp.t03_snapshot(),gen_random_uuid(),clock_timestamp()),
 false,'a calculation alone is never a verified historical issuance');
create function pg_temp.issued_delta(prior_id uuid,final_id uuid,prior_seconds int,prior_yen int,seconds int,yen int)
returns jsonb language sql as $$
 select private.attendance_v2_verification_output(jsonb_build_object(
   'template','ordinary-adjustment-nonpayment-v1','lineage',jsonb_build_object('kind','adjustment',
   'priorSeconds',prior_seconds,'priorGrossYen',prior_yen,'priorRecordId',prior_id,'priorIssuanceId',gen_random_uuid()),
   'amount',jsonb_build_object('workedSeconds',seconds,'grossYen',yen)),final_id)->'document'
$$;
with finals as (select gen_random_uuid() a,gen_random_uuid() b,gen_random_uuid() c),
deltas as (select a,b,c,pg_temp.issued_delta(a,b,36000,17800,32400,15800) first_row,
 pg_temp.issued_delta(b,c,32400,15800,34200,16800) second_row from finals)
select ok(first_row->'revisedRecordId'=second_row->'priorRecordId' and second_row=jsonb_build_object(
 'documentKind','ordinary-adjustment-nonpayment-v1','priorRecordId',b,'revisedRecordId',c,
 'workedSecondsDifference',1800,'grossYenDifference',1000)
 and 17800+(first_row->>'grossYenDifference')::int+(second_row->>'grossYenDifference')::int=16800
 and 36000+(first_row->>'workedSecondsDifference')::int+(second_row->>'workedSecondsDifference')::int=34200,
 'only adjacent signed differences reconcile to the latest gross, with no gross column') from deltas;
select is(pg_temp.issued_delta('a0000000-0000-4000-8000-000000000007','a0000000-0000-4000-8000-000000000007',
 32400,15800,34200,16800),null::jsonb,'the same final record cannot be both sides of a second adjustment');

-- #301 Q40 / #573: the unit kernel is private and consumes the authorized
-- projection. A synthetic pin below only exercises arithmetic and formats,
-- never the independent approval, identity or master resolver.
create function pg_temp.final_projection() returns jsonb language sql as $$
 select jsonb_build_object('roundingMode','confirmed-final-yen-ceiling','roundingPin',repeat('b',64))
$$;
create function pg_temp.final_money() returns jsonb language sql as $$
 select pg_temp.payroll_money()||pg_temp.final_projection()||
  '{"allowances":[{"label":"固定","amountYen":"1000","stackingMode":"coexist","stackingGroup":null,"creditCategory":null}],
    "expenses":[{"label":"経費","amountYen":"500"}]}'::jsonb
$$;
create function pg_temp.final_amount(extra_seconds integer) returns jsonb language sql as $$
 select private.attendance_v2_verify_payroll_amount(
   pg_temp.payroll_frame(jsonb_build_object('14',jsonb_build_array(32400,43200,46800,64800+extra_seconds))),
   pg_temp.final_money())
$$;
create function pg_temp.final_snapshot(extra_seconds integer) returns jsonb language sql as $$
 select pg_temp.v2_snapshot(pg_temp.final_amount(extra_seconds))||jsonb_build_object('money',pg_temp.final_money())
$$;

select is(private.attendance_v2_verification_ceiling_path(pg_temp.final_projection(),
 'ordinary-calculation-nonpayment-v2','{"kind":"initial"}',null),true,'initial result requires explicit v2 admission');
select ok(not exists(select 1 from (values
 ('legacy-v1','{"kind":"initial"}'::jsonb,null::uuid),
 ('legacy-v1','{"kind":"replacement"}',gen_random_uuid()),
 ('ordinary-calculation-nonpayment-v2','{"kind":"adjustment","priorIssuanceId":"old"}',gen_random_uuid()),
 ('ordinary-calculation-nonpayment-v2','{"kind":"replacement"}',null),
 ('legacy-v1','{"kind":"adjustment","priorIssuanceId":"old"}',gen_random_uuid())
 ) variants(template,lineage,prior_id)
 where private.attendance_v2_verification_ceiling_path(pg_temp.final_projection(),template,lineage,prior_id)
 is distinct from false),'no legacy gross, v2 adjustment or missing predecessor for this policy');
select ok(not exists(select 1 from (values
 ('{"extra":true}'::jsonb),('{"roundingMode":"documented-final-held"}'),
 ('{"roundingPin":null}'),(jsonb_build_object('roundingPin',repeat('A',64)))
 ) variants(patch) where private.attendance_v2_verification_ceiling_path(pg_temp.final_projection()||patch,
 'ordinary-calculation-nonpayment-v2','{"kind":"initial"}',null) is distinct from false),
 'a policy projection cannot change shape or reuse a held mode');

select ok(pg_temp.final_amount(30) @>
 '{"version":"ordinary-final-ceiling-v1","workedSeconds":28830,"dailySeconds":30,"baseUnits":"461280000000",
   "statutory":[{"requiredUnits":"120000000","proposedUnits":"120000000","creditedUnits":"0"}],
   "selected":[true],"allowanceYen":1000,"expenseYen":500,"grossUnits":"497400000000","grossYen":13817}'
 and pg_temp.final_amount(30)->'roundingPin'=pg_temp.final_projection()->'roundingPin',
 'Q40 one monthly ceiling: 13,816 + 2/3 gives 13,817 (not the 13,818 sum of line ceilings)');
select is(pg_temp.final_amount(90)->'grossYen','13850'::jsonb,'no extra yen when the monthly total is exact');
select is(pg_temp.final_amount(60)->'grossUnits','"498000000000"'::jsonb,'raw integer units remain exact before rounding');
select is(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{}'),
 pg_temp.payroll_money()||pg_temp.final_projection())->'grossYen','0'::jsonb,'explicit nonwork remains zero');
with frames as (select pg_temp.payroll_frame('{"14":[32400,32402]}') continuous,
 pg_temp.payroll_frame('{"14":[32400,32401,32402,32403]}') split,
 pg_temp.payroll_frame('{"15":[32400,32401],"14":[32400,32401]}') adjacent,
 pg_temp.payroll_money()||pg_temp.final_projection() money),
amounts as (select private.attendance_v2_verify_payroll_amount(continuous,money) a,
 private.attendance_v2_verify_payroll_amount(split,money) b,
 private.attendance_v2_verify_payroll_amount(adjacent,money) c from frames)
select ok(a=b and a=c and a @> '{"workedSeconds":2,"grossUnits":"32000000","grossYen":1}',
 'N17/N18 two seconds on one or two days have the same exact result without daily or segment rounding') from amounts;
select is(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{"14":[32400,43200,46800,64801]}'),
 jsonb_set(pg_temp.final_money(),'{statutory,0,proposedBps}','2499')),null::jsonb,
 'even a sub-yen shortfall is held before gross ceiling, regardless of the unrelated fixed allowance');
select is(private.attendance_v2_verify_payroll_amount(pg_temp.payroll_frame('{"14":[32400,43200,46800,64801]}'),
 jsonb_set(jsonb_set(pg_temp.final_money(),'{statutory,0,proposedBps}','2499'),
 '{allowances,0,creditCategory}','"ordinary-overtime"'))->'statutory'->0->'creditedUnits','"1600"'::jsonb,
 'a verified credit offsets only that exact sub-yen shortage');
select ok(not exists(select 1 from (values
 ('{"roundingMode":"none"}'::jsonb),('{"roundingMode":"documented-final-held"}'),
 ('{"sourceKind":"external-confirmed"}'),('{"roundingPin":null}'),(jsonb_build_object('roundingPin',repeat('a',63))),
 (jsonb_build_object('roundingPin',repeat('B',64))),('{"grossYen":13817}'),('{"grossUnits":"497400000000"}'),
 ('{"target":"daily"}')
 ) variants(patch) where private.attendance_v2_verify_payroll_amount(
 pg_temp.payroll_frame('{"14":[32400,43200,46800,64800]}'),pg_temp.final_money()||patch) is not null),
 'no extra money keys, caller total, unrecognized policy, external source or wrong proof even on integral yen');
select ok(not exists(select 1 from (values
 (pg_temp.final_money()-'roundingPin'),
 (jsonb_set(pg_temp.final_money(),'{allowances,0,roundingMode}','"none"')),
 (jsonb_set(pg_temp.final_money(),'{statutory,0,grossUnits}','"999"')),
 (jsonb_set(pg_temp.final_money(),'{expenses,0,grossYen}','100'))
 ) variants(money) where private.attendance_v2_verify_payroll_amount(
 pg_temp.payroll_frame('{"14":[32400,43200,46800,64800]}'),money) is not null),
 'missing proof or unrecognized keys on nested lines are held');

select is(pg_temp.v2_export(pg_temp.final_snapshot(30))->'document',
 '{"documentKind":"ordinary-calculation-nonpayment-v2","sealVersion":1,
   "recordId":"a0000000-0000-4000-8000-000000000006","workedSeconds":28830,"overtimeSeconds":30,"grossYen":13817}'::jsonb,
 'v2 emits only the confirmed whole amount without the source precision or policy reference');
select is(pg_temp.v2_export(pg_temp.final_snapshot(7200)),pg_temp.v2_export(pg_temp.t03_snapshot()),
 'same exact T03 gross and seconds keep the same v2 format and signature');
select ok(pg_temp.payroll_check('{"14":[32400,43200,46800,64800]}')->>'version'='ordinary-second-bps-v1'
 and not (pg_temp.payroll_check('{"14":[32400,43200,46800,64800]}') ?| array['grossUnits','roundingPin']),
 'no additional keys on the preserved none version');
select ok(not exists(select 1 from (values
 (pg_temp.final_snapshot(30)||'{"template":"ordinary-calculation-nonpayment-v1"}'::jsonb),
 (jsonb_set(pg_temp.final_snapshot(30),'{money,roundingPin}',to_jsonb(repeat('a',64)))),
 (jsonb_set(pg_temp.final_snapshot(30),'{amount,grossYen}','13816')),
 (jsonb_set(pg_temp.final_snapshot(30),'{amount,grossYen}','13818')),
 (jsonb_set(pg_temp.final_snapshot(30),'{amount,grossUnits}','497400000000')),
 (pg_temp.final_snapshot(30)#-'{amount,roundingPin}')
 ) variants(snapshot) where pg_temp.v2_export(snapshot) is not null),
 'no legacy gross, changed policy proof, missing integer string, downward or repeated rounding');
with prior as (select pg_temp.final_amount(60) a),
snap as (select pg_temp.final_snapshot(90)||jsonb_build_object('template','ordinary-adjustment-nonpayment-v1',
 'lineage',jsonb_build_object('kind','adjustment','priorIssuanceId',gen_random_uuid(),
 'priorRecordId','a0000000-0000-4000-8000-000000000007','priorGrossYen',a->'grossYen','priorSeconds',a->'workedSeconds')) s
 from prior)
select is(pg_temp.v2_export(s)->'document',
 '{"documentKind":"ordinary-adjustment-nonpayment-v1","priorRecordId":"a0000000-0000-4000-8000-000000000007",
   "revisedRecordId":"a0000000-0000-4000-8000-000000000006","workedSecondsDifference":30,"grossYenDifference":16}'::jsonb,
 'R23 signed difference is 13,850 minus 13,834, never a ceiling of the raw difference') from snap;

-- 560. The empty-db boundary exercises the real transaction lock. It
-- conveys no payroll authority. The populated concurrent test separately
-- checks that only one retrieval, one audit and one document survive.
create function pg_temp.owns_request_lock(who uuid, req uuid) returns boolean language sql stable as $$
  select exists(select 1 from pg_catalog.pg_locks l
    cross join lateral (select pg_catalog.hashtextextended(
      'attendance-v2-payroll-verification:'||who::text||':'||req::text,0) k) q
    where l.pid=pg_catalog.pg_backend_pid() and l.locktype='advisory' and l.objsubid=1
      and l.granted and l.classid::bigint=(q.k>>32 & 4294967295) and l.objid::bigint=(q.k & 4294967295))
$$;
select gen_random_uuid() as who,gen_random_uuid() as req,gen_random_uuid() as sid \gset
insert into auth.users(id,aud,role,created_at,updated_at) values(:'who','authenticated','authenticated',now(),now());
select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',:'who','session_id',:'sid')::text,true)
  as claims \gset
select is(public.apply_attendance_v2_payroll_verification(gen_random_uuid(),gen_random_uuid(),'retrieve',repeat('a',64),:'req',''),
 '{"status":"held"}'::jsonb,'a claimed user without an active session cannot request a document');
select ok(not pg_temp.owns_request_lock(:'who',:'req'),'an inactive session cannot reserve a request');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 values(gen_random_uuid()::text,:'sid',:'who',now(),now()+interval '1 hour');
select is(public.apply_attendance_v2_payroll_verification(gen_random_uuid(),gen_random_uuid(),'retrieve',repeat('a',64),:'req',''),
 '{"status":"held"}'::jsonb,'a valid session and an uncontended request cannot replace payroll authorization');
select ok(pg_temp.owns_request_lock(:'who',:'req')
 and not pg_temp.owns_request_lock(gen_random_uuid(),:'req')
 and not pg_temp.owns_request_lock(:'who',gen_random_uuid()),
 'only the signed-in actor and this exact request share a transaction lock');
select * from finish();
rollback;
