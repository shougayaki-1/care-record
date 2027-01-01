import { setTimeout as delay } from 'node:timers/promises';
import { expect, test } from '@playwright/test';
import { clickMenu, generateUser, registerStaff, setupNewOrg } from './helpers';
import { configurePayroll, confirmPayroll, downloadPayroll, publishPayroll, readOwnPayroll } from './helpers/normal-payroll';
import { openWork, setupWorkRules } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

test('入職日を訂正して元の日に戻した場合も再確認し、直前の発行に対して差額を計算する', async ({ page }) => {
  test.setTimeout(420_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });

  const owner = generateUser();
  const first = '2026-12-14';
  const second = '2026-12-15';
  const pay = { name: owner.name, month: '2026-12', start: '2026-11-16', end: '2026-12-16', effectiveFrom: first, hourlyYen: 1200 };
  const single = { ...pay, effectiveFrom: second };
  const work = { name: owner.name, start: first, end: pay.end, day: first };
  async function setStart(date: string) {
    await page.getByRole('link', { name: '所属・在籍期間と勤怠の対象' }).click();
    await page.getByRole('combobox', { name: '職員', exact: true }).click();
    await page.getByRole('option', { name: owner.name, exact: true }).click();
    await page.getByLabel('入職日').fill(date);
    await page.getByRole('button', { name: '職員の設定を保存' }).click();
    await expect(page.getByText('保存後の内容を読み込みました。')).toBeVisible();
    await expect(page.getByLabel('入職日')).toHaveValue(date);
    await page.getByRole('link', { name: '勤怠・給与設定へ' }).click();
  }
  async function seal(date: string) {
    await openWork(page, { ...work, start: date, day: date });
    await page.getByRole('button', { name: '勤務を締める', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '締めを確定', exact: true }).click();
    await expect(page.getByText('締め済み（第1版）')).toBeVisible();
  }

  await test.step('契約期間の2日とも通常の内勤を申請し承認', async () => {
    await setupNewOrg(page, owner);
    await registerStaff(page, owner.name, owner.email);
    await clickMenu(page, '勤怠・給与');
    await page.getByRole('link', { name: '勤怠・給与設定', exact: true }).click();
    await page.getByRole('switch', { name: 'この事業所を単独の雇用主として給与を計算する' }).check();
    await page.getByRole('button', { name: '運用設定を保存' }).click();
    await expect(page.getByText('保存後の内容を読み込みました。')).toBeVisible();
    await setStart(first);
    await setupWorkRules(page, work);
    await configurePayroll(page, pay);
    await clickMenu(page, '内勤を記録');
    for (const day of [first, second]) {
      await page.getByRole('button', { name: '内勤を記録', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '内勤を記録' });
      await dialog.getByLabel('件名').fill('合成試験　' + day + 'の研修');
      await dialog.getByLabel('開始日時').fill(day + 'T09:00');
      await dialog.getByLabel('終了日時').fill(day + 'T10:00');
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await expect(dialog).toBeHidden();
    }
    await openWork(page, work);
    const reviews = page.getByTestId('internal-review').filter({ hasText: owner.name });
    const approve = reviews.getByRole('button', { name: '内勤を承認', exact: true });
    await expect(approve).toHaveCount(2);
    await approve.first().click();
    await expect(approve).toHaveCount(1);
    await approve.click();
    await expect(reviews.filter({ hasText: '承認済み' })).toHaveCount(2);
    await seal(first);
    await confirmPayroll(page, pay, 1, 2400);
  });

  await test.step('15日締めの翌日に同じ月の末日締めを重ねても、確定済みの明細の発行と公開を妨げない', async () => {
    await page.getByRole('link', { name: '勤怠・給与設定', exact: true }).click();
    await page.getByRole('link', { name: '給与設定', exact: true }).click();
    const staff = page.getByRole('combobox', { name: /^職員/ });
    await staff.click();
    await page.getByRole('option', { name: owner.name }).click();
    const start = page.getByLabel('適用開始日');
    const closing = page.getByRole('combobox', { name: /^締日/ });
    await expect(start).toHaveValue(first);
    await start.fill(pay.end);
    await closing.click();
    await page.getByRole('option', { name: '月末', exact: true }).click();
    await page.getByLabel(/^変更理由/).fill('合成試験　確定済みの期間に重なる締日');
    await page.getByRole('button', { name: '給与条件を保存' }).click();
    await expect(page.getByText('確定済みの給与期間と重なるため保存できません。適用開始日と締日・算定元を確認してください。')).toBeVisible();
    await page.reload();
    await expect(start).toHaveValue(first);
    await expect(closing).toContainText('15日');
    await publishPayroll(page, pay, 1);
  });
  const initial = await downloadPayroll(page, pay, 1);
  expect(initial).toMatchObject({ amount: 2400, seconds: 7200 });

  await test.step('入職日を1日後に訂正して実績のみを計上し差額を発行', async () => {
    await page.getByRole('link', { name: '勤怠・給与設定', exact: true }).click();
    await setStart(second);
    await seal(second);
    await confirmPayroll(page, single, 2, 1200);
    await publishPayroll(page, single, 2);
  });
  const reduction = await downloadPayroll(page, single, 2);
  expect(reduction).toMatchObject({ priorRecordId: initial.recordId, amount: -1200, seconds: -3600 });

  expect(await downloadPayroll(page, single, 1, true)).toEqual(initial);
  // The actual DB enforces three issues/retrievals per actor over a rolling
  // minute. Let that window expire while we restore and publish the third
  // version. Keep the same user, server clock and all issuance events.
  const nextBatchAt = Date.now() + 61_000;
  await test.step('元の締めが有効でも初版の確認を流用せず、本人が再公開前後の版を再読', async () => {
    await page.getByRole('link', { name: '勤怠・給与設定', exact: true }).click();
    await setStart(first);
    await openWork(page, work);
    await expect(page.getByText('締め済み（第1版）')).toBeVisible();
    await expect(page.getByTestId('internal-review').filter({ hasText: '承認済み' })).toHaveCount(2);
    await confirmPayroll(page, pay, 3, 2400);
    const previous = [
      { revision: 1, gross: 2400, previous: true },
      { revision: 2, gross: 1200, previous: true, difference: -1200 },
    ];
    await readOwnPayroll(page, pay, previous);
    await publishPayroll(page, pay, 3);
    await readOwnPayroll(page, pay, [...previous, { revision: 3, gross: 2400, difference: 1200 }]);
    await test.step('同じ担当者のCSV取得上限が解除されるまで待つ', async () => {
      await delay(Math.max(0, nextBatchAt - Date.now()));
    });
    const restored = await downloadPayroll(page, pay, 3);
    expect(restored).toMatchObject({ priorRecordId: reduction.recordId, amount: 1200, seconds: 3600 });
    expect(await downloadPayroll(page, pay, 2, true)).toEqual(reduction);
    expect(await downloadPayroll(page, pay, 3, true)).toEqual(restored);
  });
});
