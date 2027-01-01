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
    or not exists(select from pg_settings where name='cron.timezone' and setting in ('GMT','UTC','Etc/UTC'))
  then raise exception 'Requires the upgraded postgres database and UTC scheduler'; end if;
  if exists (
    select from cron.job
    where (jobname in ('attendance-period-delta','attendance-period-daily')
      or command ~* '(attendance_v2_period_tick|attendance_recalc_run)')
    and (username<>current_user or database<>current_database() or jobname is null or
      not ((jobname='attendance-period-delta' and command in ('select private.attendance_v2_period_tick(8)',delta))
        or (jobname='attendance-period-daily' and command in ('select private.attendance_v2_period_tick(20)',daily))))
  ) then raise exception 'Unknown or duplicate worker registration'; end if;
  perform cron.schedule('attendance-period-delta','*/5 * * * *',delta);
  perform cron.schedule('attendance-period-daily','2 18 * * *',daily);
  if (select count(*) from cron.job where active and username=current_user and database=current_database()
      and ((jobname,schedule,command)=('attendance-period-delta','*/5 * * * *',delta)
        or (jobname,schedule,command)=('attendance-period-daily','2 18 * * *',daily)))<>2
  then raise exception 'Worker registration did not converge'; end if;
end $$;
commit;
