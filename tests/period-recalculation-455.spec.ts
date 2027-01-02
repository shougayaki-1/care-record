import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { clickMenu, generateUser, registerStaff, setupNewOrg } from './helpers';
import { openDateRange, chooseWorkMode, chooseWorkDay } from './helpers/normal-work';
import { localAttendanceFixture } from './localAttendanceFixture';

test.use({ timezoneId: 'Asia/Tokyo' });

// The runner supplies a new disposable DB and a single browser worker. Use the
// real named schedules with a shorter interval only in this local project.
const register = readFileSync('supabase/manual-migrations/20270101011633_schedule_attendance_recalculation.sql', 'utf8')
  .replace(/^begin;$/m, '').replace(/^commit;$/m, '');
const inspect = readFileSync('scripts/testing/period-recovery-455.psql', 'utf8');

test('通常の内勤承認を自動で反映し、再計算しても実働を二重計上しない (#455)', async ({ page }) => {
  test.setTimeout(180_000);
  const actor = generateUser();
  await setupNewOrg(page, actor);
  await registerStaff(page, actor.name, actor.email);
  await expect(page.locator('.MuiDrawer-modal')).toBeHidden();
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
  const run = (sql: string) => localAttendanceFixture(actor.orgName, sql, ['-v', 'day=' + day]);
  const job = run(`
    create extension if not exists pg_cron;
    do $$begin
      if exists(select from cron.job where jobname in ('attendance-period-delta','attendance-period-daily'))
      then raise exception 'Expected fresh isolated schedules'; end if;
    end$$;
    ${register}
    select cron.alter_job(jobid,schedule:='2 seconds') from cron.job where jobname='attendance-period-delta';
    select jobid from cron.job where jobname='attendance-period-delta';
  `);
  expect(job).toMatch(/^\d+$/);
  try {
    await clickMenu(page, '内勤を記録');
    await page.getByRole('button', { name: '新規記録', exact: true }).click();
    const entry = page.getByRole('dialog', { name: '内勤を記録', exact: true });
    await entry.getByLabel('件名').fill('合成研修');
    await entry.getByLabel('開始日時').fill(day + 'T10:00');
    await entry.getByLabel('終了日時').fill(day + 'T11:00');
    await entry.getByRole('button', { name: '保存', exact: true }).click();
    await expect(entry).toBeHidden();
    await expect.poll(() => run(inspect), { timeout: 60_000 }).toBe('held|-|0|t');

    await clickMenu(page, '勤怠管理');
    await chooseWorkMode(page, '勤務実績');
    await openDateRange(page);
    await page.getByLabel('期間開始', { exact: true }).fill(day);
    await page.getByLabel('期間終了（当日を含む）', { exact: true }).fill(day);
    await page.getByRole('button', { name: 'この期間を表示', exact: true }).click();
    await expect(page).toHaveURL(url => url.searchParams.get('start') === day);
    await page.getByRole('button', { name: actor.name, exact: true }).click();
    await chooseWorkDay(page, day);
    const review = page.getByTestId('internal-review').filter({ hasText: actor.name });
    await expect(review).toContainText('承認待ち');
    await review.getByRole('button', { name: '内勤を承認', exact: true }).click();
    await expect(review).toContainText('承認済み');
    await expect.poll(() => run(inspect), { timeout: 60_000 }).toBe('current|3600|1|t');
    await page.getByRole('link', { name: 'この日の再計算状況' }).click();
    await expect(page.getByRole('heading', { name: '再計算', exact: true })).toBeVisible();
    const duration = page.getByText('実働 1時間0分', { exact: true });
    await expect(duration).toBeVisible();
    await page.getByRole('button', { name: 'この日の勤怠を再計算' }).click();
    await expect(page.getByText('再計算後の状態を表示しています。')).toBeVisible();
    await page.reload();
    await expect(duration).toBeVisible();
    expect(run(`select count(*) from public.audit_events where organization_id=:'office'
      and actor_id=:'operator' and action_type='attendance.recalculation.requested' and outcome='success';`)).toBe('1');
    expect(run(inspect)?.split('|').slice(0, 3)).toEqual(['current', '3600', '1']);
    await page.getByRole('link', { name: '勤怠管理に戻る' }).click();
    await expect(page).toHaveURL(url => url.pathname === '/app/attendance-v2/work' && url.searchParams.get('day') === day
      && url.searchParams.get('start') === day && url.searchParams.get('end') === new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)
      && url.searchParams.get('workMode') === 'actuals');
    await expect(page.getByTestId('day-worked')).toContainText('実働');
  } finally {
    expect(run(`
      select count(*) from (
        select cron.unschedule(jobid) removed from cron.job where username=current_user and database=current_database()
          and ((jobname='attendance-period-delta' and jobid=${job} and command='call private.attendance_recalc_run(8)')
            or (jobname='attendance-period-daily' and command='call private.attendance_recalc_run(20)'))
      ) x where removed;`)).toBe('2');
  }
});
