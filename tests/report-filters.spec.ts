import { openFullReportOriginal } from './helpers/report-original';
import { expect, test } from '@playwright/test';
import { clickMenu, generateUser, registerClient, registerStaff, setupNewOrg } from './helpers';

test.describe('実績一覧の絞り込み保存', () => {
  test('ホームからの再訪、再読み込み、別タブで条件を復元し、リセットできる', async ({ page, context }) => {
    test.slow();
    const user = generateUser();
    await setupNewOrg(page, user);
    await registerStaff(page, user.name, user.email);
    const clientName = 'フィルター確認 利用者';
    await registerClient(page, clientName);
    await clickMenu(page, '記録を作成');
    await page.getByText(`${clientName} 様`, { exact: true }).click();
    await page.getByLabel('開始日時', { exact: true }).fill('2026-10-15T09:00');
    await page.getByLabel('終了日時', { exact: true }).fill('2026-10-15T10:00');
    await page.getByLabel('サービス提供').fill('1');
    await page.getByLabel('精算額').fill('0');
    await page.getByRole('button', { name: '送信', exact: true }).click();
    await page.getByRole('button', { name: '送信する', exact: true }).click();
    await expect(page.getByText('記録を送信しました')).toBeVisible();
    await expect(page).toHaveURL(/\/app\/record$/, { timeout: 30_000 });
    // clickMenu waits for the literal href, while reports immediately normalizes
    // restored filters into its URL. Navigate through the actual sidebar link
    // and assert the resulting filter UI instead.
    const openReports = async () => {
      const menu = page.getByRole('button', { name: 'メニューを開く' });
      if (await menu.isVisible()) {
        // Wait for the previous drawer's exit before opening it again, then
        // target the visible mobile dialog instead of a hidden desktop link.
        await expect(page.locator('.MuiDrawer-modal')).toBeHidden();
        await menu.click();
        const drawer = page.getByRole('dialog');
        await expect(drawer).toBeVisible();
        await drawer.getByRole('link', { name: '全件表示', exact: true }).click();
        await expect(drawer).toBeHidden();
      } else {
        await page.getByRole('link', { name: '全件表示', exact: true }).click();
      }
      await expect(page.getByRole('button', { name: '絞り込みを解除' })).toBeVisible();
    };
    await openReports();
    await page.getByRole('combobox', { name: /^利用者 / }).click();
    await page.getByRole('option', { name: clientName, exact: true }).click();
    await page.getByLabel('開始日', { exact: true }).fill('');
    await page.getByLabel('終了日', { exact: true }).fill('2026-10-20');
    await page.getByRole('combobox', { name: /^状態 / }).click();
    await page.getByRole('option', { name: '承認待ち', exact: true }).click();
    const assertFilters = async (target: typeof page) => {
      await expect(target.getByRole('combobox', { name: /^利用者 / })).toHaveText(clientName);
      await expect(target.getByLabel('開始日', { exact: true })).toHaveValue('');
      await expect(target.getByLabel('終了日', { exact: true })).toHaveValue('2026-10-20');
      await expect(target.getByRole('combobox', { name: /^状態 / })).toHaveText('承認待ち');
      await expect(target.getByText('検索結果: 1 件', { exact: true })).toBeVisible();
    };
    await assertFilters(page);
    await expect(page).toHaveURL(/recordStatus=pending/);
    await page.getByRole('button', { name: '帳票・出力', exact: true }).click();
    await expect(page).toHaveURL(/view=export/);
    await assertFilters(page);
    await expect(page.getByText('出力対象：検索結果のすべての記録')).toBeVisible();
    await expect(page.getByRole('button', { name: 'CSV', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '記録一覧へ戻る', exact: true }).click();
    await expect(page).not.toHaveURL(/view=export/);
    await assertFilters(page);
    await clickMenu(page, '記録を作成');
    await expect(page.getByRole('heading', { name: '利用者を選択', exact: true })).toBeVisible();
    await openReports();
    await assertFilters(page);
    const originalEntry = page.getByRole('button', { name: /の原本を確認$/ }).first();
    await openFullReportOriginal(page, originalEntry, async original => {
      await expect(original.getByRole('button', { name: '承認', exact: true })).toBeVisible();
      await expect(original.getByRole('button', { name: '差戻し', exact: true })).toHaveCount(0);
    });
    await expect(page.getByText('記録の確認・承認')).toBeVisible();
    await openReports();
    await assertFilters(page);
    await page.reload();
    await assertFilters(page);

    const reopened = await context.newPage();
    await reopened.goto('/app/reports');
    await assertFilters(reopened);
    await reopened.close();

    // A successful bulk transition clears selection without changing filters.
    await page.getByRole('checkbox', { name: `${clientName}の記録を選択`, exact: true }).check();
    await page.getByRole('button', { name: '一括承認', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '承認する', exact: true }).click();
    await expect(page.getByText('一括承認しました', { exact: true })).toBeVisible();
    await expect(page.getByText('検索結果: 0 件', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '一括承認', exact: true })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: /^状態 / })).toHaveText('承認待ち');
    await expect(page.getByLabel('終了日', { exact: true })).toHaveValue('2026-10-20');

    await page.getByRole('combobox', { name: /^状態 / }).click();
    await page.getByRole('option', { name: '承認済み', exact: true }).click();
    await expect(page).toHaveURL(url => url.searchParams.get('status') === 'all' && url.searchParams.get('recordStatus') === 'approved');
    await expect(page.getByText('検索結果: 1 件', { exact: true })).toBeVisible();
    await page.getByRole('checkbox', { name: `${clientName}の記録を選択`, exact: true }).check();
    await page.getByRole('button', { name: '一括差戻し', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '差し戻す', exact: true }).click();
    await expect(page.getByText('差し戻しました', { exact: true })).toBeVisible();
    await expect(page.getByText('検索結果: 0 件', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '一括差戻し', exact: true })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: /^状態 / })).toHaveText('承認済み');

    await page.getByRole('button', { name: '絞り込みを解除' }).click();
    await expect(page.getByRole('combobox', { name: /^利用者 / })).toHaveText('全員');
    await expect(page.getByLabel('終了日', { exact: true })).toHaveValue('');
    await expect(page).toHaveURL(/clientId=all/);
    await page.reload();
    await expect(page.getByRole('combobox', { name: /^利用者 / })).toHaveText('全員');
  });
});
