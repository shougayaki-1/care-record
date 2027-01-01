import { expect, test } from '@playwright/test';
import { clickMenu, generateUser, registerStaff, setupNewOrg } from './helpers';
import { correctAndResealWork, openWork, sealWork, setupWorkRules } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

test('通常停止中もマイ勤怠から本人の締め履歴と締め直し前の実働を再読できる', async ({ page }) => {
  test.setTimeout(300_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });

  const owner = generateUser();
  const period = { name: owner.name, start: '2026-12-14', day: '2026-12-14', end: '2026-12-16' };
  const settings = page.getByRole('link', { name: '勤怠・給与設定', exact: true });
  const saved = page.getByText('保存後の内容を読み込みました。');
  const heading = page.getByRole('heading', { name: '自分の締め履歴', exact: true });
  const first = page.getByRole('listitem').filter({ hasText: '2026-12-14 〜 2026-12-15（第1版）' });
  const second = page.getByRole('listitem').filter({ hasText: '2026-12-14 〜 2026-12-15（第2版）' });
  const stop = page.getByText(/勤怠・給与の更新は停止中です/);
  const verify = async () => {
    await expect(heading).toBeVisible();
    await expect(first).toContainText('この事業所の実働 1時間締め日時');
    await expect(second).toContainText('この事業所の実働 1時間15分締め日時');
    await expect(page.getByText('合成試験　申し送りを反映')).toHaveCount(0);
  };

  await test.step('名簿と勤務規則を設定し、勤務時間を締める', async () => {
    await setupNewOrg(page, owner);
    await registerStaff(page, owner.name, owner.email);
    await clickMenu(page, '勤怠・給与');
    await settings.click();
    await page.getByRole('link', { name: '所属・在籍期間と勤怠の対象' }).click();
    await page.getByRole('combobox', { name: '職員', exact: true }).click();
    await page.getByRole('option', { name: owner.name, exact: true }).click();
    await page.getByLabel('入職日').fill(period.start);
    await page.getByRole('button', { name: '職員の設定を保存' }).click();
    await expect(saved).toBeVisible();
    await page.getByRole('link', { name: '勤怠・給与設定へ' }).click();
    await setupWorkRules(page, period);
    await openWork(page, period);
    await page.getByLabel(/^開始時刻/).fill('09:00:00');
    await page.getByLabel(/^終了時刻/).fill('10:00:00');
    await page.getByLabel(/^補完・訂正の理由/).fill('合成試験　研修に参加');
    await page.getByRole('button', { name: '勤務を追加', exact: true }).click();
    await expect(page.getByTestId('day-worked')).toHaveText('実働 1時間');
    await sealWork(page, period);
    await page.getByRole('link', { name: 'マイ勤怠', exact: true }).click();
    await expect(first).toBeVisible();
    await expect(second).toHaveCount(0);
  });

  await test.step('勤務を訂正して再度締め、通常停止後に記録画面から履歴を開く', async () => {
    await correctAndResealWork(page, period);
    await settings.click();
    await page.getByRole('switch', { name: '勤怠・給与を利用する', exact: true }).uncheck();
    await page.getByRole('button', { name: '運用設定を保存' }).click();
    await expect(saved).toBeVisible();
    await expect(stop).toBeVisible();
    await page.goto('/app/record');
    await expect(page.getByRole('button', { name: owner.orgName })).toBeVisible({ timeout: 30_000 });
    await clickMenu(page, '勤怠・給与');
    await expect(page).toHaveURL(url => url.pathname === '/app/attendance-v2/me');
    await expect(stop).toBeVisible();
    await verify();
    await page.reload();
    await verify();
    await page.getByRole('button', { name: '締め履歴を再読', exact: true }).click();
    await verify();
  });
});
