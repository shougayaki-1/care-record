import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';
import { leaveSettings, submitOwnLeave } from './leaveRequest';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠試験のみ');
test('通常の本人申請から担当者承認、台帳の再読、取消まで', async ({ page, browser }) => {
  test.slow();
  const reviewer = await browser.newPage();
  try {
    const { ticket } = await submitOwnLeave(page, reviewer);
    await reviewer.goto('/app/attendance-v2/workflow');
    await reviewer.locator('a[href="/app/attendance-v2/workflow/' + ticket + '"]').click();
    await reviewer.getByRole('button', { name: '承認して反映' }).click();
    await expect(reviewer.getByText('承認済み', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('残り 4日', { exact: true })).toBeVisible();
    await expect(page.getByText(/反映済み\s+休暇 8時間\s+給与対象 8時間\s+実働への加算 0分/)).toBeVisible();
    await page.getByRole('link', { name: '休暇台帳で確認' }).click();
    await expect(page.getByText('残り 4日', { exact: true })).toBeVisible();
    await reviewer.getByRole('button', { name: '承認を取り消す' }).click();
    await expect(reviewer.getByText('取消済み', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('残り 5日', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /の申請\s+取消済み/ })).toBeVisible();
  } finally {
    await reviewer.close();
  }
});

test('付与期限、半日・時間単位、本人の権限失効と重複を業務RPCで確認', async ({ page }) => {
  const owner = generateUser();
  await setupNewOrg(page, owner);
  const sql = leaveSettings() + '\n' + readFileSync('scripts/testing/verify-leave-application.psql', 'utf8');
  expect(fixture(owner.orgName, sql)).toBe('checked');
});
