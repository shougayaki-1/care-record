import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { clickMenu, generateUser, setupNewOrg } from './helpers';
import { approveVisit, client, day, internalTitle, inviteWorker, submitSources } from './helpers/normal-sources';
import { approveInternal, verifyWorkSeconds } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });
const month = day.slice(0, 7);

async function ownHistory(page: Page, status: '承認待ち' | '承認済み') {
  await expect(page.getByRole('heading', { name: '履歴', level: 1 })).toBeVisible();
  await page.getByLabel('日付絞り込み').fill(day);
  const visit = page.locator('[data-record-key^="report:"]');
  const internal = page.locator('[data-record-key^="internal:"]');
  await expect(visit).toHaveCount(1);
  await expect(internal).toHaveCount(1);
  await expect(visit).toContainText(client);
  await expect(internal).toContainText(internalTitle);
  for (const row of [visit, internal]) {
    await expect(row.getByText(status, { exact: true })).toBeVisible();
  }
  const visitKey = await visit.getAttribute('data-record-key');
  const internalKey = await internal.getAttribute('data-record-key');
  expect(visitKey).toMatch(/^report:[0-9a-f-]{36}$/);
  expect(internalKey).toMatch(/^internal:[0-9a-f-]{36}$/);
  return { report: visitKey!.slice('report:'.length), internal: internalKey };
}

async function openStatistics(admin: Page) {
  await clickMenu(admin, '統計・予実管理');
  await admin.getByLabel('対象月', { exact: true }).fill(month);
  await expect(admin.getByText('全職員合計', { exact: true })).toBeVisible();
  await expect(admin.getByText('実績 2.00h', { exact: true })).toBeVisible();
  // The initial comparison is compact; the same totals and row breakdown
  // remain available through their explicit disclosures.
  await expect(admin.getByRole('region', { name: /^予実の内訳：/ })).toHaveCount(0);
  await admin.getByRole('button', { name: '合計の内訳を確認' }).click();
  const detail = admin.getByRole('button', { name: /^予実詳細を開く：/ });
  await detail.click();
  for (const label of ['サービス 1.0h', '内勤 1.0h']) {
    await expect(admin.getByText(label, { exact: true }).filter({ visible: true })).toHaveCount(2);
  }
  await admin.getByRole('button', { name: '合計の内訳を閉じる' }).click();
  await admin.getByRole('button', { name: /^予実詳細を閉じる：/ }).click();
  expect(await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function downloadStatistics(admin: Page, tab: 'スタッフ別' | '利用者別', name: string, pending: number) {
  const exportButton = admin.getByRole('button', { name: 'CSVダウンロード' });
  await expect(exportButton).toBeEnabled();
  const [download] = await Promise.all([admin.waitForEvent('download'), exportButton.click()]);
  expect(download.suggestedFilename()).toBe('稼働集計_' + month + '_' + tab + '.csv');
  const csv = await readFile(await download.path(), 'utf8');
  const lines = csv.split('\n');
  expect(lines).toHaveLength(2);
  // The workspace may have extra premium columns. These synthetic names
  // contain no commas, and the standard nine export columns are invariant.
  const header = lines[0].split(',');
  const row = lines[1].split(',');
  expect(header.slice(0, 9)).toEqual([
    '\uFEFF氏名', '予定時間(h)', '実績時間(h)', 'サービス(h)', '移動(h)', '内勤(h)', '差異(h)', '承認待ち件数', '差戻し件数',
  ]);
  expect(row).toHaveLength(header.length);
  const total = tab === 'スタッフ別' ? '2.00' : '1.00';
  expect(row.slice(0, 9)).toEqual([
    '"' + name + '"', '0.00', total, '1.00', '0.00', tab === 'スタッフ別' ? '1.00' : '0.00', total, String(pending), '0',
  ]);
  expect(csv).not.toContain(internalTitle);
  return csv;
}

test('提供・内勤の承認前後に従来の統計、明細、稼働集計CSVと本人履歴を再読する', async ({ browser, page }) => {
  test.setTimeout(330_000);
  expect(process.env.APP_ENV).toBe('test');
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(new URL(process.env.E2E_SUPABASE_TARGET_URL!).hostname).toBe('127.0.0.1');
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const employee = generateUser();
  const work = { name: employee.name, start: day, end: '2026-12-15', day };
  const context = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await context.newPage();
    const original = await test.step('通常の名簿と招待から記録担当者が提供と内勤を各1件提出', async () => {
      await setupNewOrg(admin, owner);
      await inviteWorker(admin, page, employee);
      await submitSources(page);
      await clickMenu(page, '自分の履歴');
      return ownHistory(page, '承認待ち');
    });
    await test.step('通常統計は承認待ち件数を含め、勤怠は承認された原本だけ反映', async () => {
      await openStatistics(admin);
      await expect(admin.getByText('承認待ちあり 2', { exact: true }).filter({ visible: true })).toBeVisible();
      await downloadStatistics(admin, 'スタッフ別', employee.name, 2);
      await approveVisit(admin, employee.name);
      await verifyWorkSeconds(admin, work, 3600, 'pending');
      await approveInternal(admin, work);
      await verifyWorkSeconds(admin, work, 7200);
      await page.reload();
      expect(await ownHistory(page, '承認済み')).toEqual(original);
    });
    await test.step('承認後の統計とCSVは同じ時間を一度だけ集計し、利用者別には内勤を含めない', async () => {
      await openStatistics(admin);
      await expect(admin.getByText(/^承認待ちあり/)).toHaveCount(0);
      await admin.getByRole('button', { name: '予実詳細を開く：' + employee.name, exact: true }).click();
      await expect(admin.getByText(new RegExp(internalTitle + '.*13:00.*14:00')).filter({ visible: true })).toBeVisible();
      const visit = admin.getByRole('link', { name: new RegExp('^実績確認：.*' + client + '.*10:00.*11:00') });
      await expect(visit).toHaveAttribute('href', new RegExp('reportId=' + original.report + '(?:&|$)'));
      const staffCsv = await downloadStatistics(admin, 'スタッフ別', employee.name, 0);
      await admin.getByRole('tab', { name: '利用者別' }).click();
      await expect(admin.getByText('全利用者合計', { exact: true })).toBeVisible();
      await expect(admin.getByText('実績 1.00h', { exact: true })).toBeVisible();
      await expect(admin.getByText('内勤 1.0h', { exact: true })).toHaveCount(0);
      await downloadStatistics(admin, '利用者別', client, 0);
      await admin.reload();
      await admin.getByLabel('対象月', { exact: true }).fill(month);
      await expect(admin.getByText('実績 2.00h', { exact: true })).toBeVisible();
      expect(await downloadStatistics(admin, 'スタッフ別', employee.name, 0)).toBe(staffCsv);
    });
    await test.step('記録の提出権限だけでは統計とCSVにアクセスできない', async () => {
      await page.goto('/app/statistics');
      await expect(page.getByText('この画面を表示する権限がありません。')).toBeVisible();
      await expect(page.getByRole('button', { name: 'CSVダウンロード' })).toHaveCount(0);
      await expect(page.getByText('全職員合計', { exact: true })).toHaveCount(0);
    });
  } finally {
    await context.close();
  }
});
