begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(5);
-- Pure canonical calculator, two ordinary five-hour days. No records,
-- contracts, payroll input, candidate, close, statement or event is created.
create function pg_temp.rate_sample(p_rate text,p_missing boolean default false) returns jsonb language sql as $$
  select private.payroll_calculation('2027-01-01','2027-01-03',1,
    jsonb_build_array(jsonb_build_object('from','2027-01-01','until','2027-01-03','policy',
      '{"source":"internal","closingDay":15,"shortMonth":"last","unit":"hour",
       "visitYen":null,"internalYen":null,"supplementYen":null,"premiumBasisYen":null,
       "premiumBps":[2500,5000,3500,2500],"leave":"hold","leaveYen":null,"partial":"actual","rounding":"none","items":[]}'::jsonb
       ||jsonb_build_object('baseYen',p_rate))),
    jsonb_build_object('status','ready','dailySeconds',0,'additionalWeeklySeconds',0,'over60Seconds',0,
      'workedSeconds',36000,'paidLeaveSeconds',0,'days',
      (select jsonb_agg(jsonb_build_object('workDate',d,'dailySeconds',0,'additionalWeeklySeconds',0,'over60Seconds',0,
        'overtimeSeconds',0,'holidaySeconds',0,'nightSeconds',0,'paidLeaveSeconds',0,'visitCount',1,
        'visitSeconds',18000,'internalSeconds',0,'supplementSeconds',0,'workedSeconds',18000) order by d)
       from (values ('2027-01-01'::date),('2027-01-02'::date)) days(d)
       where not p_missing or d='2027-01-01')),null)
$$;
select is(pg_temp.rate_sample('1600')#>>'{detail,gross}','16000','existing calculator base, complete synthetic input');
select is(pg_temp.rate_sample('1700')#>>'{detail,gross}','17000','same canonical path with candidate rate');
select is((pg_temp.rate_sample('1700')#>>'{detail,gross}')::bigint-(pg_temp.rate_sample('1600')#>>'{detail,gross}')::bigint,
 1000::bigint,'+100 yen per hour over 10 ordinary hours; no additional allowance');
select is(pg_temp.rate_sample('1700',true)->>'reason','attendance','incomplete daily basis remains held');
select ok(not has_function_privilege('mcp_import',
 'private.payroll_calculation(date,date,bigint,jsonb,jsonb,jsonb)','EXECUTE'),'pure calculator is not an external permission');
select * from finish();
rollback;
