import { expect, test } from '@playwright/test';
import { clickMenu, generateUser, registerClient, registerStaff, setupNewOrg } from './helpers';
import { approveVisit, client } from './helpers/normal-sources';
import { openWork, setupWorkRules, openWorkDisclosure, chooseWorkMode, chooseWorkDay } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

test('承認後に休憩中の提供が判明し、内勤の訂正と締め直しで実働と休憩を再読できる', async ({ page }) => {
  test.setTimeout(360_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });

  const owner = generateUser();
  const day = '2026-12-01';
  const work = { name: owner.name, day, start: day, end: '2026-12-02' };
  const review = page.getByTestId('internal-review').filter({ hasText: owner.name });
  const interruption = page.getByText('休憩と重なる勤務 12:15〜12:30', { exact: true });
  const rest = page.getByText('実働と重ならない休憩 45分', { exact: true });
  const returnLink = page.getByRole('button', { name: '内勤の承認・差戻しへ', exact: true });
  const reseal = page.getByRole('button', { name: '訂正後の勤務を締める', exact: true });
  const confirm = page.getByRole('dialog').getByRole('button', { name: '締めを確定', exact: true });

  async function approve(breaks: [string, string][]) {
    await expect(review).toContainText('承認待ち');
    for (const [index, [from, until]] of breaks.entries()) {
      await review.getByRole('button', { name: '休憩を追加' }).click();
      await review.getByLabel('休憩開始（日本時間）').nth(index).fill(day + 'T' + from);
      await review.getByLabel('休憩終了（日本時間）').nth(index).fill(day + 'T' + until);
    }
    await review.getByRole('button', { name: '内勤を承認', exact: true }).click();
    await expect(review).toContainText('承認済み');
  }

  await test.step('9時から18時までの内勤に休憩1時間を記録し、実働8時間を締める', async () => {
    await setupNewOrg(page, owner);
    await registerClient(page, client);
    await registerStaff(page, owner.name, owner.email);
    await setupWorkRules(page, work);
    await clickMenu(page, '内勤を記録');
    await page.getByRole('button', { name: '新規記録', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '内勤を記録', exact: true });
    await dialog.getByLabel('件名').fill('合成試験　研修');
    await dialog.getByLabel('開始日時').fill(day + 'T09:00');
    await dialog.getByLabel('終了日時').fill(day + 'T18:00');
    await dialog.getByLabel(/^内勤時間/).fill('8');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).toBeHidden();
    await openWork(page, work);
    await approve([['12:00', '13:00']]);
    await expect(page.getByTestId('day-worked')).toHaveText('実働 8時間');
    await chooseWorkMode(page, '期間締め');
    await page.getByRole('button', { name: '勤務を締める', exact: true }).click();
    await confirm.click();
    await expect(page.getByText('締め済み（第1版）')).toBeVisible();
  });

  await test.step('休憩中の提供を承認し、実働を残したまま保留した理由と訂正先を再読', async () => {
    await clickMenu(page, '記録を作成');
    await page.getByText(client + ' 様', { exact: true }).click();
    await page.getByLabel('開始日時', { exact: true }).fill(day + 'T12:15');
    await page.getByLabel('終了日時', { exact: true }).fill(day + 'T12:30');
    await page.getByLabel('サービス提供').fill('0.25');
    await page.getByLabel('精算額').fill('0');
    await page.getByRole('button', { name: '送信', exact: true }).click();
    await page.getByRole('button', { name: '送信する', exact: true }).click();
    await expect(page.getByText('記録を送信しました')).toBeVisible();
    await approveVisit(page, owner.name);
    await openWork(page, work);
    await expect(interruption).toBeVisible();
    await page.reload();
    await expect(interruption).toBeVisible();
    await expect(rest).toBeVisible();
    await expect(page.getByText(/休憩の記録を確認してください/)).toBeVisible();
    await expect(page.getByTestId('day-worked')).toHaveText('反映済み 8時間15分');
    await expect(page.getByRole('link', { name: '原本を開く' })).toHaveCount(2);
    await chooseWorkMode(page, '期間締め');
    await expect(reseal).toHaveCount(0);
    await chooseWorkDay(page, day);
    await returnLink.click();
    await expect(page.getByRole('heading', { name: '内勤の承認・差戻し', exact: true })).toBeFocused();
  });

  await test.step('正規の差戻し・再申請を経て15分の実働を一度だけ反映し、両版を再読', async () => {
    await review.locator('summary').first().click();
    await review.getByRole('button', { name: '内勤を差し戻す' }).click();
    await review.getByLabel(/^差戻し理由/).fill('合成試験　休憩の中断を確認');
    await review.getByRole('button', { name: '差戻しを確定' }).click();
    await review.getByLabel(/^内勤時間/).fill('8.25');
    await review.getByLabel(/^訂正理由/).fill('合成試験　中断の15分を反映');
    await review.getByRole('button', { name: '内勤を再申請' }).click();
    await approve([['12:00', '12:15'], ['12:30', '13:00']]);
    await expect(interruption).toHaveCount(0);
    await expect(returnLink).toHaveCount(0);
    await expect(rest).toBeVisible();
    await expect(page.getByTestId('day-worked')).toHaveText('実働 8時間15分');
    await chooseWorkMode(page, '期間締め');
    await openWorkDisclosure(page, '時間外・深夜・休日・休暇の内訳');
    await expect(page.getByText(/日超 15分/)).toBeVisible();
    await page.getByLabel(/^締め直す理由/).fill('合成試験　休憩と実働を照合');
    await reseal.click();
    await confirm.click();
    await expect(page.getByText('締め済み（第2版）')).toBeVisible();
    await page.reload();
    await expect(page.getByText(/現在の締め.*第2版.*実働 8時間15分/)).toBeVisible();
    await expect(page.getByText(/過去の締め.*第1版.*実働 8時間/)).toBeVisible();
    await chooseWorkDay(page, day);
    await expect(rest).toBeVisible();
  });
});
