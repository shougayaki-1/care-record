-- Apply once via the protected operations connection, only on authorization
-- to start the worker. No feature, tenant or payroll operation is enabled.
begin;
create extension if not exists pg_cron;
do $$
begin
 if current_user<>'postgres' or not exists(
   select from pg_settings where name='cron.timezone' and setting in ('GMT','UTC','Etc/UTC')
 ) then raise exception 'Requires postgres and UTC scheduler';end if;
 if exists(select from cron.job where jobname in ('attendance-period-delta','attendance-period-daily')
    and (username<>current_user or database<>current_database() or command not in
       ('select private.attendance_v2_period_tick(8)','select private.attendance_v2_period_tick(20)')))
   then raise exception 'Unknown worker definition';end if;
 -- The reserved 03:02 JST slot starts the larger daily reconciliation.
 -- Regular ticks continue its durable per-contract cursor after interruption.
 perform cron.schedule('attendance-period-delta','*/5 * * * *','select private.attendance_v2_period_tick(8)');
 perform cron.schedule('attendance-period-daily','2 18 * * *','select private.attendance_v2_period_tick(20)');
end$$;
commit;
