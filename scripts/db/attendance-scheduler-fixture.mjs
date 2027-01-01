// The caller owns a fresh, unlinked database. Only fixed schedule operations
// and observations live here. All business operations require a user session.
import { readFileSync } from 'node:fs';
import { requireCheck } from './disposable-auth-fixture.mjs';

const install = readFileSync(new URL('../../supabase/manual-migrations/20270101011633_schedule_attendance_recalculation.sql', import.meta.url), 'utf8');

const inspect = readFileSync(new URL('./inspect-attendance-schedule.sql', import.meta.url), 'utf8').trim().replace(/;$/, '');

export function attendanceScheduler(sql) {
  const qualified = 'private.attendance_v2_dependency_receipts';
  return Object.freeze({
    async holdDispatch(saveAndApprove) {
      requireCheck(sql(`create extension if not exists pg_cron;
        select not exists(select from cron.job)
          and not exists(select from private.attendance_recalc_progress)
          and (select count(*)=3 from auth.users)
          and (select count(*)=2 from public.organizations)
          and not exists(select from storage.objects);`) === 't', 'Clean native fixture required.');
      // The original save, approval and change receipts are never disabled.
      sql(`alter table ${qualified} disable trigger attendance_dispatch;`);
      try {
        await saveAndApprove();
      } finally {
        sql(`alter table ${qualified} enable trigger attendance_dispatch;`);
      }
      requireCheck(sql(`select count(distinct local_tx)=2 from ${qualified}
        where source_kind='actual' and local_tx is not null;`) === 't', 'Both native changes must be durable.');
    },
    startDaily() {
      // Keep registration, replay and the shortened test timing atomic.
      // Neither five-minute nor daily wall clock boundaries can race them.
      const body = install.match(/^begin;\r?\n([\s\S]+?)^commit;\s*$/m)?.[1];
      requireCheck(body?.includes('do $$'), 'Unexpected schedule transaction.');
      const registration = body.slice(body.indexOf('do $$'));
      const mustReject = `do $rejected$
        begin
          begin
            ${registration}
            raise sqlstate '23514' using message='Unexpected schedule accepted';
          exception when raise_exception then
            if sqlerrm<>'Unexpected, paused or duplicate worker registration' then raise; end if;
          end;
        end $rejected$;`;
      sql(`begin;
        select cron.schedule('attendance-period-delta','*/5 * * * *','select private.attendance_v2_period_tick(8)');
        select cron.schedule('attendance-period-daily','2 18 * * *','select private.attendance_v2_period_tick(20)');
        ${body}
        ${body}
        do $inspection$
        begin
          if not exists (select from (${inspect}) summary where full_visibility and scheduler_enabled and history_enabled
            and registered=2 and expected_active=2 and old_entry_points=0 and conflicts=0 and not duplicate_or_extra)
          then raise exception 'Schedule inspection failed'; end if;
        end $inspection$;
        savepoint approved_schedules;
        select cron.alter_job(jobid,active:=false) from cron.job where jobname='attendance-period-daily';
        ${mustReject}
        rollback to approved_schedules;
        select cron.schedule('synthetic-old-worker','*/7 * * * *','select private.attendance_v2_run_period(null)');
        ${mustReject}
        rollback to approved_schedules;
        select cron.alter_job(jobid,schedule:='2 seconds',active:=(jobname='attendance-period-daily'))
          from cron.job where jobname in ('attendance-period-daily','attendance-period-delta');
        commit;`);
    },
    pause() {
      sql(`select cron.alter_job(jobid,active:=false) from cron.job
          where jobname in ('attendance-period-daily','attendance-period-delta');`);
    },
    startDelta() {
      sql(`select cron.alter_job(jobid,active:=true) from cron.job where jobname='attendance-period-delta';`);
    },
    async observe(daily) {
      const expected = daily ? 1 : 2;
      const job = daily ? 'attendance-period-daily' : 'attendance-period-delta';
      const limit = daily ? 20 : 8;
      const deadline = performance.now() + 30_000;
      do {
        const seen = sql(`select count(distinct p.target_id)=${expected}
          from private.attendance_recalc_progress p
          join private.attendance_v2_recalc_targets t using(target_id)
          join cron.job_run_details d on p.checked_at between d.start_time and d.end_time
          join cron.job j using(jobid)
          where j.jobname='${job}' and d.status='succeeded' and j.command=d.command
            and j.command='call private.attendance_recalc_run(${limit})'
            and t.effect='time' and p.state='current' and p.worked_seconds=${daily ? 3600 : 1800};`);
        if (seen === 't') return;
        await new Promise(resolve => setTimeout(resolve, 400));
      } while (performance.now() < deadline);
      requireCheck(false, daily ? 'Daily recovery not observed.' : 'Delta processing not observed.');
    },
    stop() {
      requireCheck(sql(`select count(*) filter(where cron.unschedule(jobid)) from cron.job
        where jobname in ('attendance-period-daily','attendance-period-delta');`) === '2', 'Temporary cron cleanup failed.');
    },
  });
}
