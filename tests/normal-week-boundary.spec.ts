import { expect, test } from '@playwright/test';
import { clickMenu, generateUser, registerStaff, setupNewOrg } from './helpers';
import { approveInternal, chooseWorkDay, chooseWorkMode, setupWorkRules, openWorkDisclosure } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

test('週をまたぐ内勤の週超過が一致しないときだけ締めを保留し、訂正後の締めを再読する', async ({ page }) => {
  test.setTimeout(300_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });

  const owner = generateUser();
  const period = { name: owner.name, start: '2026-08-03', end: '2026-08-11', day: '2026-08-09' };
  const choose = (day: string) => chooseWorkDay(page, day);
  const held = page.getByText(/週をまたぐ勤務をどちらの週に含めるかで時間外が変わる/);
  const close = page.getByRole('button', { name: '勤務を締める', exact: true });

  await test.step('通常の職員と月曜起算・日曜法定休日の勤務規則を登録し、日曜から月曜に続く内勤を承認', async () => {
    await setupNewOrg(page, owner);
    await registerStaff(page, owner.name, owner.email);
    await setupWorkRules(page, period);
    await clickMenu(page, '内勤を記録');
    await page.getByRole('button', { name: '新規記録', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '内勤を記録', exact: true });
    await dialog.getByLabel('件名').fill('合成試験　夜間対応');
    await dialog.getByLabel('開始日時').fill('2026-08-09T22:00');
    await dialog.getByLabel('終了日時').fill('2026-08-10T02:00');
    await dialog.getByLabel(/^内勤時間/).fill('4');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).toBeHidden();
    await approveInternal(page, period);
    await expect(page.getByTestId('day-worked')).toHaveText('実働 2時間');
  });

  await test.step('前週の通常勤務が40時間になり、月曜の2時間に週超過の差が生じる', async () => {
    for (const day of ['03', '04', '05', '06', '07']) {
      await choose('2026-08-' + day);
      await openWorkDisclosure(page, '勤務の補完・訂正');
      await page.getByLabel(/^開始時刻/).fill('09:00:00');
      await page.getByLabel(/^終了時刻/).fill('17:00:00');
      await page.getByLabel(/^補完・訂正の理由/).fill('合成試験　確認済みの勤務');
      await page.getByRole('button', { name: '勤務を追加', exact: true }).click();
      await expect(page.getByTestId('day-worked')).toHaveText('実働 8時間');
    }
    await choose('2026-08-08');
    await openWorkDisclosure(page, '勤務がなかった日を確定');
    await page.getByRole('button', { name: 'この日を非勤務にする', exact: true }).click();
    await chooseWorkMode(page, '期間締め');
    await expect(held).toBeVisible();
    await page.reload();
    await expect(held).toBeVisible();
    await expect(close).toHaveCount(0);
    await choose('2026-08-10');
    await expect(page.getByTestId('day-worked')).toHaveText('実働 2時間');
  });

  await test.step('金曜の実働を6時間に訂正し、両方の計算で週超過がなくなった期間を締める', async () => {
    await choose('2026-08-07');
    await openWorkDisclosure(page, '勤務の補完・訂正');
    await page.getByRole('combobox', { name: '補完・訂正内容' }).click();
    await page.getByRole('option', { name: '勤務時間を短縮' }).click();
    await page.getByLabel(/^開始時刻/).fill('15:00:00');
    await page.getByLabel(/^終了時刻/).fill('17:00:00');
    await page.getByLabel(/^補完・訂正の理由/).fill('合成試験　退勤は15時と確認');
    await page.getByRole('button', { name: '訂正を反映', exact: true }).click();
    await expect(page.getByTestId('day-worked')).toHaveText('実働 6時間');
    await chooseWorkMode(page, '期間締め');
    await expect(held).toHaveCount(0);
    await expect(page.getByTestId('work-total')).toHaveText('対象期間の実働 42時間');
    await openWorkDisclosure(page, '時間外・深夜・休日・休暇の内訳');
    await expect(page.getByText(/追加の週超 0分/)).toBeVisible();
    await close.click();
    await page.getByRole('dialog').getByRole('button', { name: '締めを確定' }).click();
    await expect(page.getByText('締め済み（第1版）')).toBeVisible();
    await page.reload();
    await expect(page.getByText(/現在の締め.*第1版.*実働 42時間/)).toBeVisible();
    await chooseWorkDay(page, period.day);
    await expect(page.getByTestId('internal-review')).toContainText('承認済み');
  });
});
