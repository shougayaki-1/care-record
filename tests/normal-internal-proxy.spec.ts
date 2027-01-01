import { expect, test, type Page } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { clickMenu, generateUser, registerStaff, setupNewOrg } from './helpers';
import { day, inviteWorker } from './helpers/normal-sources';
import { verifyWorkSeconds } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

const title = '合成試験　代理入力の記録';
const otherTitle = '合成試験　本人が入力した別の記録';
const note = '合成試験　原本だけのメモ';
const reason = '合成試験　終了時刻の確認';
const otherReason = '合成試験　本人のみに差戻し';

async function record(page: Page, name: string, label: string, hour: number) {
  await page.getByRole('button', { name: '新規記録', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '内勤を記録' });
  await dialog.getByRole('combobox', { name: /担当スタッフ/ }).click();
  await page.getByRole('option', { name, exact: true }).click();
  await dialog.getByLabel('件名').fill(label);
  await dialog.getByLabel('開始日時').fill(day + 'T' + hour + ':00');
  await dialog.getByLabel('終了日時').fill(day + 'T' + (hour + 1) + ':00');
  await dialog.getByLabel('メモ').fill(note);
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toBeHidden();
}

const row = (page: Page, label: string) => page.locator('[id^="internal-"]').filter({ hasText: label });
async function remand(admin: Page, label: string, message: string) {
  const item = row(admin, label);
  await item.getByLabel(label + 'の詳細', { exact: true }).click();
  await item.getByRole('button', { name: '内勤を差し戻す' }).click();
  await item.getByLabel(/^差戻し理由/).fill(message);
  await item.getByRole('button', { name: '差戻しを確定' }).click();
  await expect(item.getByText('差戻し', { exact: true })).toBeVisible();
}

async function reread(page: Page) {
  await page.reload();
  await page.locator('main input[type="month"]').fill(day.slice(0, 7));
}

test('代理入力者は自分が作成した差戻しだけを再申請し、閲覧権限のない内勤履歴を開かない', async ({ browser, page }) => {
  test.setTimeout(300_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const author = generateUser();
  const context = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await context.newPage();
    await setupNewOrg(admin, owner);
    await registerStaff(admin, owner.name, owner.email);
    await inviteWorker(admin, page, author, 'internal-proxy');
    await clickMenu(page, '内勤を記録');
    await expect(page.getByText('内勤履歴の閲覧権限はありません。')).toBeVisible();
    await record(page, owner.name, title, 13);
    await clickMenu(admin, '内勤を記録');
    await record(admin, owner.name, otherTitle, 10);
    await reread(admin);
    await remand(admin, title, reason);
    await remand(admin, otherTitle, otherReason);

    await reread(page);
    const item = page.getByTestId('proxy-internal-return');
    await expect(item).toHaveCount(1);
    await expect(item).toContainText(owner.name);
    await expect(item).toContainText(reason);
    await expect(page.getByText('内勤履歴の閲覧権限はありません。')).toBeVisible();
    for (const hidden of [title, otherTitle, note, otherReason, '内勤の承認・訂正履歴']) {
      await expect(page.getByText(hidden, { exact: false })).toHaveCount(0);
    }
    await expect(page.getByRole('button', { name: /内勤を承認|内勤を差し戻す/ })).toHaveCount(0);
    await item.getByLabel('内勤終了（日本時間）').fill(day + 'T14:15');
    await item.getByLabel('内勤時間').fill('1.25');
    await item.getByLabel(/^訂正理由/).fill('合成試験　終了は14時15分');
    await item.getByRole('button', { name: '内勤を再申請' }).click();
    await expect(page.getByRole('status').filter({ hasText: '内勤再申請' })).toBeVisible();
    await expect(page.getByText('この月の代理入力に差戻しはありません。')).toBeVisible();

    await reread(admin);
    const revised = row(admin, title);
    await expect(revised).toContainText('1.25h');
    await revised.getByLabel(title + 'の詳細', { exact: true }).click();
    await revised.getByRole('button', { name: '内勤を承認' }).click();
    await expect(revised.getByText('承認済み', { exact: true })).toBeVisible();
    await reread(admin);
    await expect(revised).toContainText('1.25h');
    await expect(row(admin, otherTitle).getByText('差戻し', { exact: true })).toBeVisible();
    await verifyWorkSeconds(admin, { name: owner.name, start: day, day, end: '2026-12-15' }, 4500);
    await reread(page);
    await expect(page.getByText('この月の代理入力に差戻しはありません。')).toBeVisible();
    await expect(item).toHaveCount(0);
    await expect(page.getByText(title)).toHaveCount(0);
  } finally {
    await context.close();
  }
});
