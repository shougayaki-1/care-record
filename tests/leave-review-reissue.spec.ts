import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { leaveSettings, submitOwnLeave } from './leaveRequest';
import { fixture } from './ownPublication';
import { generateUser, setupNewOrg } from './helpers';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の勤怠V2試験のみ');

test('本人が提出した休暇の担当権限が失効し、再付与後の再申請だけが承認される', async ({ page, browser }) => {
  test.slow();
  const reviewer = await browser.newPage();
  try {
    const { owner, ticket } = await submitOwnLeave(page, reviewer);
    const inbox = '/app/attendance-v2/workflow';
    fixture(owner.orgName, readFileSync('scripts/testing/renew-review-grant.psql', 'utf8'), [
      '-v', 'previous=' + ticket,
    ]);
    await reviewer.goto(inbox + '/' + ticket);
    await expect(reviewer.getByRole('button', { name: '承認して反映' })).toHaveCount(0);
    await page.goto('/app/attendance-v2');
    await page.getByRole('button', { name: /担当変更.*再申請する/ }).click();
    await expect(page.getByText('審査待ち', { exact: true })).toBeVisible();
    const next = new URL(page.url()).pathname;
    expect(next).toMatch(/^\/app\/attendance-v2\/workflow\/[a-f0-9-]{36}$/);
    expect(next).not.toBe(inbox + '/' + ticket);
    await reviewer.goto(inbox);
    await reviewer.locator('a[href="' + next + '"]').click();
    await reviewer.getByRole('button', { name: '承認して反映' }).click();
    await expect(reviewer.getByText('承認済み', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('承認済み', { exact: true })).toBeVisible();
    const counted = fixture(owner.orgName, `
      select count(*) from private.attendance_v2_workflow_reissues r
        join private.attendance_v2_leave_movements m using(ticket)
        where r.organization_id=:'office' and r.previous_ticket=:'previous' and not m.reversed;
    `, ['-v', 'previous=' + ticket]);
    expect(counted).toBe('1');
  } finally {
    await reviewer.close();
  }
});

test('承認後に担当権限が変わっても本人の再確認依頼では消化を戻さず、現担当が再承認・取消できる', async ({ page, browser }) => {
  test.slow();
  const reviewer = await browser.newPage();
  try {
    const { owner, day, ticket } = await submitOwnLeave(page, reviewer);
    const path = '/app/attendance-v2/me/leave?day=' + day;
    const reviewAgain = async (original: string) => {
      fixture(owner.orgName, readFileSync('scripts/testing/renew-review-grant.psql', 'utf8'), ['-v', 'previous=' + original]);
      await page.goto(path);
      await expect(page.getByText('残り 4日', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: '承認済み休暇の再確認を依頼' }).click();
      await expect(page.getByText('審査待ち', { exact: true })).toBeVisible();
      const next = new URL(page.url()).pathname;
      expect(next.endsWith('/' + original)).toBe(false);
      await expect(page.getByText('残り 4日', { exact: true })).toBeVisible();
      await reviewer.goto(next);
      await expect(reviewer.getByRole('button', { name: '承認しない', exact: true })).toHaveCount(0);
      return next.split('/').at(-1)!;
    };
    await reviewer.goto('/app/attendance-v2/workflow/' + ticket);
    await reviewer.getByRole('button', { name: '承認して反映' }).click();
    await expect(reviewer.getByText('承認済み', { exact: true })).toBeVisible();
    const renewed = await reviewAgain(ticket);
    await reviewer.getByRole('button', { name: '再承認して反映' }).click();
    await expect(reviewer.getByText('承認済み', { exact: true })).toBeVisible();
    await expect(reviewer.getByText('残り 4日', { exact: true })).toBeVisible();
    await reviewAgain(renewed);
    await reviewer.getByRole('button', { name: '元の承認を取り消す' }).click();
    await expect(reviewer.getByText('残り 5日', { exact: true })).toBeVisible();
    await page.goto(path);
    await expect(page.getByText('残り 5日', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '休暇を申請' })).toBeEnabled();
  } finally {
    await reviewer.close();
  }
});

test('再開しても旧承認権限を復活させず、再付与後の審査で元の消化を一度だけ戻す', async ({ page }) => {
  const owner = generateUser();
  await setupNewOrg(page, owner);
  const setup = leaveSettings() + '\n' + readFileSync('scripts/testing/leave-resume-281.psql','utf8');
  expect(fixture(owner.orgName, setup)).toBe('checked');
});
