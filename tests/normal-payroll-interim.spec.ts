import { expect, test } from '@playwright/test';
import { clickMenu, generateUser, registerStaff, setupNewOrg } from './helpers';
import { configurePayroll, confirmPayroll, downloadPayroll, publishPayroll, readOwnPayroll } from './helpers/normal-payroll';
import { openWork, setupWorkRules, sealWork } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

test('次の単価を登録済みでも、同じ契約の期中単価を追加し、旧版を残して差額を確認できる', async ({ page }) => {
  test.setTimeout(420_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const firstDay = '2026-12-11';
  const changedDay = '2026-12-14';
  const pay = { name: owner.name, month: '2026-12', start: '2026-11-16', end: '2026-12-16', effectiveFrom: firstDay, hourlyYen: 1200 };
  const work = { name: owner.name, start: firstDay, end: pay.end, day: firstDay };
  const rate = page.getByLabel(/^時給（円）/);
  const first = page.getByLabel('適用開始日');
  const last = page.getByLabel(/^最終適用日/);
  async function selectStaff() {
    const staff = page.getByRole('combobox', { name: /^職員/ });
    await staff.click();
    await page.getByRole('option', { name: owner.name }).click();
    await expect(staff).toContainText(owner.name);
  }
  async function chooseTerm(from: string, until: string, hourlyYen: number) {
    await page.getByRole('combobox', { name: '契約と適用期間' }).click();
    await page.getByRole('option', { name: from + ' ～ ' + until }).click();
    await expect(first).toHaveValue(from);
    await expect(rate).toHaveValue(String(hourlyYen));
  }
  async function saveChange(amount: number, reason: string) {
    await rate.fill(String(amount));
    await page.getByLabel(/^変更理由/).fill(reason);
    await page.getByRole('button', { name: '給与条件を保存' }).click();
    await expect(page.getByText('給与条件を保存しました。')).toBeVisible();
    await page.reload();
    await selectStaff();
  }

  await test.step('通常の設定で自分の名簿と12月の単価、翌年の単価を登録', async () => {
    await setupNewOrg(page, owner);
    await registerStaff(page, owner.name, owner.email);
    await clickMenu(page, '勤怠・給与');
    await page.getByRole('link', { name: '勤怠・給与設定', exact: true }).click();
    await page.getByRole('switch', { name: 'この事業所を単独の雇用主として給与を計算する' }).check();
    await page.getByRole('button', { name: '運用設定を保存' }).click();
    await expect(page.getByText('保存後の内容を読み込みました。')).toBeVisible();
    await page.getByRole('link', { name: '所属・在籍期間と勤怠の対象' }).click();
    await selectStaff();
    await page.getByLabel('入職日').fill(firstDay);
    await page.getByRole('button', { name: '職員の設定を保存' }).click();
    await expect(page.getByText('保存後の内容を読み込みました。')).toBeVisible();
    await page.getByRole('link', { name: '勤怠・給与設定へ' }).click();
    await setupWorkRules(page, work);
    await configurePayroll(page, pay);
    await first.fill('2027-01-01');
    await saveChange(1400, '合成試験　翌年の改定');
    await expect(rate).toHaveValue('1400');
  });

  await test.step('2日各1時間で一度締めて確定し初版を公開', async () => {
    for (const day of [firstDay, changedDay]) {
      await openWork(page, { ...work, day });
      await page.getByLabel(/^開始時刻/).fill('09:00:00');
      await page.getByLabel(/^終了時刻/).fill('10:00:00');
      await page.getByLabel(/^補完・訂正の理由/).fill('合成試験　研修の補完');
      await page.getByRole('button', { name: '勤務を追加', exact: true }).click();
      await expect(page.getByTestId('day-worked')).toHaveText('実働 1時間');
    }
    await sealWork(page, work);
    await confirmPayroll(page, pay, 1, 2400);
    await publishPayroll(page, pay, 1);
  });
  const original = await downloadPayroll(page, pay, 1);
  expect(original).toMatchObject({ amount: 2400, seconds: 7200 });

  await test.step('12月14日からの単価を明示し前後の適用期間を再読', async () => {
    await page.getByRole('link', { name: '勤怠・給与設定', exact: true }).click();
    await page.getByRole('link', { name: '給与設定', exact: true }).click();
    await selectStaff();
    await chooseTerm(firstDay, '2026-12-31', 1200);
    await first.fill(changedDay);
    await expect(page.getByText(/2026-12-14 から 2026-12-31 までの給与条件を変更/)).toBeVisible();
    await expect(last).toHaveValue('2026-12-31');
    await expect(last).toHaveJSProperty('readOnly', true);
    await saveChange(1300, '合成試験　改定日の訂正');
    await chooseTerm(firstDay, '2026-12-13', 1200);
    await chooseTerm(changedDay, '2026-12-31', 1300);
    await chooseTerm('2027-01-01', '継続中', 1400);
  });
  await test.step('勤務を再度締めずに再確認し、旧版・新版・同じ記録のCSVを再読', async () => {
    await confirmPayroll(page, pay, 2, 2500);
    await readOwnPayroll(page, pay, [{ revision: 1, gross: 2400, previous: true }]);
    await publishPayroll(page, pay, 2);
    await readOwnPayroll(page, pay, [
      { revision: 1, gross: 2400, previous: true }, { revision: 2, gross: 2500, difference: 100 },
    ]);
    expect(await downloadPayroll(page, pay, 2)).toMatchObject({ priorRecordId: original.recordId, amount: 100, seconds: 0 });
    expect(await downloadPayroll(page, pay, 1, true)).toEqual(original);
  });
});
