begin;
set search_path=public,extensions,pg_temp;
select plan(7);
select ok(private.attendance_v2_ordinary_payroll_setup_dates('2026-06-01','2026-07-01','2026-09-01','2026-08-01'),
  'signed work/rate month, grant action end and contract end are independent finite dates');
select ok(not private.attendance_v2_ordinary_payroll_setup_dates('-infinity','2026-07-01','2026-09-01','2026-08-01'),'infinite start denied');
select ok(not private.attendance_v2_ordinary_payroll_setup_dates('2026-06-01','infinity','infinity','infinity'),'infinite rate end denied');
select ok(not private.attendance_v2_ordinary_payroll_setup_dates('2026-06-01','2026-07-01','infinity','2026-08-01'),'infinite contract denied');
select ok(not private.attendance_v2_ordinary_payroll_setup_dates('2026-06-01','2026-07-01','infinity','infinity'),'infinite grant denied');
select ok(not private.attendance_v2_ordinary_payroll_setup_dates('2026-06-01','2026-07-01','2026-07-30','2026-08-01'),'grant cannot lengthen short contract');
select ok(not private.attendance_v2_ordinary_payroll_setup_dates('2026-06-01','2026-07-01',null,'2026-08-01'),'missing contract end is not infinity or default');
select * from finish();
rollback;
