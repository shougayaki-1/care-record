import { openFullReportOriginal } from './helpers/report-original';
import { expect, test } from '@playwright/test';
import { clickMenu, generateUser, registerClient, registerStaff, setupNewOrg } from './helpers';

test.describe('記録画面の切替', () => {
  test('別の利用者の記録画面へ移動しても前の利用者の内容を表示しない', async ({ page }) => {
    const user = generateUser();
    const firstClient = '切替確認 利用者A';
    const secondClient = '切替確認 利用者B';

    await setupNewOrg(page, user);
    await registerClient(page, firstClient);
    await registerClient(page, secondClient);

    await clickMenu(page, '記録を作成');
    await expect(page.getByText('利用者を選択')).toBeVisible();

    const firstClientCard = page.getByText(`${firstClient} 様`);
    await expect(firstClientCard).toBeVisible({ timeout: 30_000 });
    await firstClientCard.click();
    await expect(page.getByRole('heading', { name: `${firstClient} 様` })).toBeVisible();

    // ブラウザの戻る操作(page.goBack())には依存しない。Next.js 16.2系のルーター
    // キャッシュには戻る/進む操作時に別の動的ルートの内容を誤って表示する既知の
    // 回帰があり(例: https://github.com/vercel/next.js/issues/92187)、
    // このテストが検証したい「別の利用者の記録画面へ移動しても前の利用者の
    // 内容を表示しない」こと自体とは無関係な失敗を招くため、サイドバーメニュー
    // から明示的に一覧へ再遷移する。
    await clickMenu(page, '記録を作成');
    await expect(page.getByText('利用者を選択')).toBeVisible();

    const secondClientCard = page.getByText(`${secondClient} 様`);
    await expect(secondClientCard).toBeVisible({ timeout: 30_000 });
    await secondClientCard.click();
    await expect(page.getByRole('heading', { name: `${secondClient} 様` })).toBeVisible();
    await expect(page.getByRole('heading', { name: `${firstClient} 様` })).toHaveCount(0);
  });
});

test('未承認の一覧から再訪しても、閲覧監査前に本文や承認ボタンを表示しない', async ({ page }) => {
  test.slow();
  const user = generateUser();
  await setupNewOrg(page, user);
  // Don't use the hamburger until the previous mobile drawer has fully exited.
  const waitForDrawerExit = async () => expect(page.locator('.MuiDrawer-modal')).toBeHidden();
  const openMenu = async (name: string) => {
    await waitForDrawerExit();
    const menu = page.getByRole('button', { name: 'メニューを開く' });
    if (await menu.isVisible()) {
      await menu.click();
      const drawer = page.getByRole('dialog');
      await expect(drawer).toBeVisible();
      await drawer.getByRole('link', { name, exact: true }).click();
      await waitForDrawerExit();
    } else {
      await page.getByRole('link', { name, exact: true }).click();
    }
  };
  await registerStaff(page, user.name, user.email);

  const records = [
    { client: '再訪確認 利用者A', serviceTime: '1', endTime: '10:00' },
    { client: '再訪確認 利用者B', serviceTime: '2', endTime: '11:00' },
  ];
  const today = await page.evaluate(() => {
    const date = new Date();
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  });
  for (const { client, serviceTime, endTime } of records) {
    await waitForDrawerExit();
    await registerClient(page, client);
    await openMenu('記録を作成');
    await expect(page).toHaveURL(/\/app\/record$/);
    await page.getByText(`${client} 様`, { exact: true }).click();
    await page.getByLabel('開始日時', { exact: true }).fill(`${today}T09:00`);
    await page.getByLabel('終了日時', { exact: true }).fill(`${today}T${endTime}`);
    await page.getByLabel('サービス提供').fill(serviceTime);
    await page.getByLabel('移動', { exact: true }).fill('0.5');
    await page.getByLabel('精算額').fill('0');
    await page.getByRole('button', { name: '送信', exact: true }).click();
    await page.getByRole('button', { name: '送信する', exact: true }).click();
    await expect(page.getByText('記録を送信しました')).toBeVisible();
    await expect(page).toHaveURL(/\/app\/record$/);
  }

  // Both responsive list branches expose the exact original in the
  // client/date button's accessible name; bulk selection is independent.
  const detailButton = (client: string) => page.getByRole('button', {
    name: new RegExp('^' + client + ' .*の原本を確認$'),
  });
  const body = page.getByLabel('サービス提供');
  const approve = page.getByRole('button', { name: '承認', exact: true });
  const [first, second] = records;
  await openMenu('未承認・差戻し');
  await openFullReportOriginal(page, detailButton(first.client));
  await expect(body).toHaveValue(first.serviceTime);
  const firstPath = new URL(page.url());
  const firstReportId = firstPath.searchParams.get('reportId');
  expect(firstReportId).not.toBeNull();
  await expect(approve).toBeEnabled();
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await openFullReportOriginal(page, detailButton(second.client));
  await expect(body).toHaveValue(second.serviceTime);
  await expect(approve).toBeEnabled();
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(detailButton(first.client)).toBeVisible();

  // Pause the first Action for this already visited detail route. The original
  // authorized request still runs unchanged once released.
  let requestWaiting = false;
  let releaseRequest!: () => void;
  const release = new Promise<void>((resolve) => { releaseRequest = resolve; });
  await page.route((url) => url.pathname === firstPath.pathname && url.searchParams.get('reportId') === firstReportId, async route => {
    if (route.request().method() === 'POST' && route.request().headers()['next-action'] && !requestWaiting) {
      requestWaiting = true;
      await release;
    }
    await route.continue();
  });

  try {
    await openFullReportOriginal(page, detailButton(first.client));
    await expect.poll(() => requestWaiting).toBe(true);
    await expect(body).toBeHidden();
    await expect(approve).toBeHidden();
  } finally {
    releaseRequest();
  }
  await expect(body).toHaveValue(first.serviceTime);
  await expect(approve).toBeEnabled();
});
