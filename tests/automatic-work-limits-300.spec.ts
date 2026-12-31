import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠試験のみ');

function setup() {
  const sql = (name: string) => readFileSync('scripts/testing/' + name + '.psql', 'utf8');
  const identity = sql('attendance-v2-request').split('select gen_random_uuid() as source_id');
  const authority = sql('attendance-v2-multi-office');
  const signIn = authority.match(/create function pg_temp\.sign_in\([^]*?\n\$\$;/u);
  const issue = authority.match(/create function pg_temp\.issue\([^]*?\nend \$\$;/u);
  const source = authority.match(/insert into private\.attendance_v2_office_source_decisions[^]*?(?=insert into private\.attendance_v2_manual_initial_submissions)/u);
  // Only the signed assignment, work rules and published shifts are used.
  // Yesterday's overlapping shift must not be added to approved actuals.
  const settings = sql('leave-settings-299').split('insert into private.attendance_v2_leave_entitlements');
  const scope = settings[0].split('with items as (');
  if (identity.length !== 2 || !signIn || !issue || !source || settings.length !== 2 || scope.length !== 2) {
    throw new Error('Synthetic settings helper changed');
  }
  const plan = scope[1].replaceAll('pg_temp.today()', '(pg_temp.today()-1)').replace('17:00', '11:00');
  return [identity[0], signIn[0], issue[0], scope[0], 'with items as (' + plan, sql('limit-settings-300'),
    source[0], sql('limit-agreement-300')].join('\n');
}

test('実績7時間を通常提出・承認して本人と担当者に未消化予定込みの90%を表示', async ({ page, browser }) => {
  test.slow();
  const other = await browser.newPage();
  try {
    const worker = generateUser();
    const reviewer = generateUser();
    await setupNewOrg(page, worker);
    await setupNewOrg(other, reviewer);
    const day = fixture(worker.orgName, setup(), ['-v', 'reviewer_org=' + reviewer.orgName]);
    expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await page.goto('/app/attendance-v2/me/manual?workDate=' + day);
    await page.getByLabel(/1：勤務の開始/).fill('09:00');
    await page.getByLabel(/1：勤務の終了/).fill('16:00');
    await page.getByRole('button', { name: '入力内容を確認' }).click();
    await page.getByRole('checkbox', { name: /この日の勤務をすべて入力しました/ }).check();
    await page.getByRole('button', { name: '未承認として提出' }).click();
    await expect(page.getByText(/未承認として提出しました/)).toBeVisible();
    await other.goto('/app/attendance-v2/initial-reviews?workDate=' + day);
    await other.getByRole('link', { name: '審査を開く' }).click();
    await other.getByRole('button', { name: 'この勤務を承認' }).click();
    await other.getByRole('button', { name: '承認を確定' }).click();
    await expect(other.getByText(/この提出を承認しました/)).toBeVisible();
    await page.goto('/app/attendance-v2');
    await expect(page.getByText('勤務目標の90%に到達')).toBeVisible();
    await page.getByRole('link', { name: '勤務目標と上限を確認' }).click();
    await expect(page.getByText('承認済み実績 7時間0分 ＋ 未消化予定 2時間0分')).toBeVisible();
    await page.reload();
    await expect(page.getByText('勤務目標の90%に到達')).toHaveCount(1);
    await other.goto('/app/attendance-v2');
    await expect(other.getByText('担当する勤務時間の確認が1件あります。')).toBeVisible();
    await other.getByRole('link', { name: '勤務目標と上限を確認' }).click();
    await expect(other.getByRole('heading', { name: /Synthetic original/ })).toBeVisible();
    await expect(other.getByText('勤務目標の90%に到達')).toBeVisible();
  } finally {
    await other.close();
  }
});

test('上限境界・予定変更・権限失効と実績受付の分離', async ({ page }) => {
  const owner = generateUser();
  await setupNewOrg(page, owner);
  const sql = setup() + '\n' + readFileSync('scripts/testing/verify-work-warnings.psql', 'utf8');
  expect(fixture(owner.orgName, sql)).toBe('checked');
});

test('勤務目標の通算表示は全対象日の専用許可を要し、失効しても計算を維持する', async ({ page }) => {
  const owner = generateUser();
  await setupNewOrg(page, owner);
  // Keep the two prior days inside #300's 31-day review window on every run.
  const days = readFileSync('scripts/testing/attendance-v2-multi-office.psql', 'utf8')
    .replace("interval '1 month')::date as day", "interval '2 days')::date as day");
  const proof = readFileSync('scripts/testing/combined-work-limits-281.psql', 'utf8');
  expect(fixture(owner.orgName, days + '\n' + proof)).toBe('checked');
});
