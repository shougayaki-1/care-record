-- Run only when to_regclass('cron.job') and to_regclass('cron.job_run_details')
-- are present. No raw commands, error messages, job names or staff data.
with expected(name, cadence, callback, previous) as (
  values ('attendance-period-delta','*/5 * * * *','call private.attendance_recalc_run(8)',
          'select private.attendance_v2_period_tick(8)'),
         ('attendance-period-daily','2 18 * * *','call private.attendance_recalc_run(20)',
          'select private.attendance_v2_period_tick(20)')
), relevant as (
  select j.jobid, e.name, j.active, j.command, j.database, j.username,
    coalesce(j.command=e.callback,false) as current_callback,
    coalesce(j.command=e.previous,false) as old_callback,
    coalesce(j.schedule=e.cadence and j.database=current_database() and j.username=current_user
      and j.nodename=current_setting('cron.host',true) and j.nodeport=current_setting('port')::integer,false) as destination_ok
  from cron.job j left join expected e on j.jobname=e.name
  where e.name is not null or j.command ~* '(attendance_v2_(period_tick|run_period|register_contract_period|sync_report_changes|recalc_(step|sweep|dispatch|sealed_cases))|attendance_recalc_run|recalc_(process|recover))'
), observed as (
  select r.*, case when d.status is null then 'unobserved'
         when d.status='succeeded' then 'succeeded' when d.status='failed' then 'failed' else 'in progress' end as latest,
         d.start_time
  from relevant r left join lateral (
    select h.status,h.start_time from cron.job_run_details h
    where h.jobid=r.jobid and h.command=r.command and h.database=r.database and h.username=r.username
    order by h.runid desc limit 1
  ) d on true
)
select current_database() as target_database, current_user as target_role, current_setting('port')::integer as target_port,
  current_setting('cron.timezone',true) as scheduler_timezone,
  current_setting('cron.database_name',true)=current_database() as scheduler_database_ok,
  current_setting('cron.launch_active_jobs',true)='on' as scheduler_enabled,
  current_setting('cron.log_run',true)='on' as history_enabled,
  not (row_security_active('cron.job'::regclass) or row_security_active('cron.job_run_details'::regclass)) as full_visibility,
  count(*) as registered, count(*) filter(where active) as active,
  count(*) filter(where active and destination_ok and current_callback) as expected_active,
  count(*) filter(where old_callback) as old_entry_points,
  count(*)>count(distinct name) as duplicate_or_extra,
  count(*) filter(where not active or not destination_ok or not (current_callback or old_callback)) as conflicts,
  max(latest) filter(where name='attendance-period-delta' and current_callback and destination_ok) as delta_last,
  max(start_time) filter(where name='attendance-period-delta' and current_callback and destination_ok) as delta_started_at,
  max(latest) filter(where name='attendance-period-daily' and current_callback and destination_ok) as daily_last,
  max(start_time) filter(where name='attendance-period-daily' and current_callback and destination_ok) as daily_started_at
from observed;
