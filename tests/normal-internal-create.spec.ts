import { expect, test, type Page } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { clickMenu, generateUser, setupNewOrg } from './helpers';
import { openDateRange } from './helpers/normal-work';
import { day, internalTitle, inviteWorker } from './helpers/normal-sources';

test.use({ timezoneId: 'Asia/Tokyo' });
const note = '合成試験　原本メモ';
const returned = '合成試験　会議の終了時刻を再確認';
const correction = '合成試験　会議の終了は14時15分';

async function checkCreateOnly(page: Page) {
  await expect(page.getByText('内勤履歴の閲覧権限はありません。')).toBeVisible();
  await expect(page.getByRole('button', { name: '新規記録', exact: true })).toBeEnabled();
  await expect(page.locator('main input[type="month"]')).toHaveCount(0);
  await expect(page.getByText(internalTitle, { exact: true })).toHaveCount(0);
  await expect(page.getByText(returned, { exact: false })).toHaveCount(0);
}

async function readAsManager(page: Page) {
  await page.locator('main input[type="month"]').fill(day.slice(0, 7));
  await expect(page.getByText(internalTitle, { exact: true })).toHaveCount(1);
}

test('内勤の作成のみを付与した本人が登録し、履歴を開かず差戻しを訂正して承認を受ける', async ({ browser, page }) => {
  test.setTimeout(240_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const employee = generateUser();
  const ownerContext = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await ownerContext.newPage();
    await setupNewOrg(admin, owner);
    await inviteWorker(admin, page, employee, 'internal-create');
    await clickMenu(page, '内勤を記録');
    await checkCreateOnly(page);
    await page.getByRole('button', { name: '新規記録', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '内勤を記録' });
    // A confirmed single staff member is displayed directly, not in a disabled selector.
    await expect(dialog.getByText('担当スタッフ', { exact: true })).toBeVisible();
    await expect(dialog.getByText(employee.name, { exact: true })).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: /担当スタッフ/ })).toHaveCount(0);
    await dialog.getByLabel('件名').fill(internalTitle);
    await dialog.getByLabel('開始日時').fill(day + 'T13:00');
    await dialog.getByLabel('終了日時').fill(day + 'T14:00');
    await dialog.getByLabel('メモ').fill(note);
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await checkCreateOnly(page);

    await clickMenu(admin, '内勤を記録');
    await readAsManager(admin);
    await expect(admin.getByText('承認待ち', { exact: true })).toBeVisible();
    await admin.getByLabel(internalTitle + 'の詳細', { exact: true }).click();
    await admin.getByRole('button', { name: '内勤を差し戻す' }).click();
    await admin.getByLabel(/^差戻し理由/).fill(returned);
    await admin.getByRole('button', { name: '差戻しを確定' }).click();
    await expect(admin.getByText('差戻し', { exact: true })).toBeVisible();

    await page.reload();
    await checkCreateOnly(page);
    await clickMenu(page, 'マイ勤怠');
    await page.getByRole('link', { name: '自分の勤務', exact: true }).click();
    await openDateRange(page);
    await page.getByLabel('期間開始', { exact: true }).fill(day);
    await page.getByLabel('期間終了（当日を含む）', { exact: true }).fill(day);
    await page.getByRole('button', { name: 'この期間を表示', exact: true }).click();
    const review = page.getByTestId('internal-review').filter({ hasText: employee.name });
    await expect(review).toContainText(returned);
    await expect(page.getByText(internalTitle, { exact: false })).toHaveCount(0);
    await expect(page.getByText(note, { exact: false })).toHaveCount(0);
    await expect(review.getByRole('button', { name: '内勤を承認' })).toHaveCount(0);
    await review.getByLabel('内勤終了（日本時間）').fill(day + 'T14:15');
    await review.getByLabel('内勤時間').fill('1.25');
    await review.getByLabel(/^訂正理由/).fill(correction);
    await review.getByRole('button', { name: '内勤を再申請' }).click();
    await expect(page.getByRole('status').filter({ hasText: '内勤再申請' })).toBeVisible();
    await expect(review).toHaveCount(0);

    await admin.reload();
    await readAsManager(admin);
    await expect(admin.getByText('1.25h', { exact: true })).toBeVisible();
    await admin.getByLabel(internalTitle + 'の詳細', { exact: true }).click();
    await admin.getByText(/内勤の承認・訂正履歴（2件）/).click();
    await expect(admin.getByText(correction, { exact: false })).toBeVisible();
    await admin.getByRole('button', { name: '内勤を承認' }).click();
    await expect(admin.getByText('承認済み', { exact: true })).toBeVisible();
    await admin.reload();
    await readAsManager(admin);
    await expect(admin.getByText('承認済み', { exact: true })).toBeVisible();
    await clickMenu(page, '内勤を記録');
    await checkCreateOnly(page);
  } finally {
    await ownerContext.close();
  }
});
