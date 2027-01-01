-- Run with the protected postgres operations connection after the forward
-- schema has been verified. The names replace the two historical schedules.
-- No enrollment, approval, close, issue, publication or external delivery.
begin;
create extension if not exists pg_cron;
do $$
declare
  delta constant text:='call private.attendance_recalc_run(8)';
  daily constant text:='call private.attendance_recalc_run(20)';
begin
  if current_user<>'postgres' or current_database()<>'postgres'
    or auth.uid() is not null or auth.role() is not null
    or to_regprocedure('private.attendance_recalc_run(integer)') is null
    or row_security_active('cron.job'::regclass)
    or current_setting('cron.database_name',true) is distinct from current_database()
    or current_setting('cron.launch_active_jobs',true) is distinct from 'on'
    or not exists(select from pg_settings where name='cron.timezone' and setting in ('GMT','UTC','Etc/UTC'))
  then raise exception 'Requires the upgraded postgres database and UTC scheduler'; end if;
  perform pg_advisory_xact_lock(hashtextextended('attendance-recalculation-registration',455));
  if exists (
    select from cron.job
    where (jobname in ('attendance-period-delta','attendance-period-daily')
      or command ~* '(attendance_v2_(period_tick|run_period|register_contract_period|sync_report_changes|recalc_(step|sweep|dispatch|sealed_cases))|attendance_recalc_run|recalc_(process|recover))')
    and (not active or username<>current_user or database<>current_database() or jobname is null
      or nodename is distinct from current_setting('cron.host',true) or nodeport is distinct from current_setting('port')::int or
      not ((jobname='attendance-period-delta' and schedule='*/5 * * * *' and command in ('select private.attendance_v2_period_tick(8)',delta))
        or (jobname='attendance-period-daily' and schedule='2 18 * * *' and command in ('select private.attendance_v2_period_tick(20)',daily))))
  ) then raise exception 'Unexpected, paused or duplicate worker registration'; end if;
  perform cron.schedule('attendance-period-delta','*/5 * * * *',delta);
  perform cron.schedule('attendance-period-daily','2 18 * * *',daily);
  if (select count(*) from cron.job where active and username=current_user and database=current_database()
      and nodename=current_setting('cron.host',true) and nodeport=current_setting('port')::int
      and ((jobname,schedule,command)=('attendance-period-delta','*/5 * * * *',delta)
        or (jobname,schedule,command)=('attendance-period-daily','2 18 * * *',daily)))<>2
  then raise exception 'Worker registration did not converge'; end if;
end $$;
commit;
