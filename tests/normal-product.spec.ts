import { expect, test, type Page } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { clickMenu, generateUser, login, logout, setupNewOrg } from './helpers';
import { approveVisit, day, inviteWorker, submitSources } from './helpers/normal-sources';
import { openAttendanceSettings, approveInternal, correctAndResealWork, exerciseNonworkCorrection, sealWork, setupWorkRules, verifyWorkSeconds, chooseWorkMode } from './helpers/normal-work';
import { configurePayroll, confirmPayroll, downloadPayroll, publishPayroll, readOwnPayroll } from './helpers/normal-payroll';

test.use({ timezoneId: 'Asia/Tokyo' });
type User = ReturnType<typeof generateUser>;
const end = '2026-12-16';

async function enter(page: Page, user: User, section: 'work' | 'me') {
  await logout(page);
  await login(page, user.email, user.password);
  await clickMenu(page, section === 'me' ? 'マイ勤怠' : '勤怠管理');
  await expect(page).toHaveURL(url => url.pathname === '/app/attendance-v2/' + section);
  // A URL change or a closing mobile drawer does not establish that the
  // authorized destination has rendered and is ready for the next operation.
  const main = page.getByRole('main');
  if (section === 'work') {
    await expect(main.getByRole('tab', { name: '日々の確認', exact: true })).toBeVisible();
  } else {
    await expect(main.getByRole('link', { name: '自分の給与明細', exact: true })).toBeVisible();
  }
  const menuButton = page.getByRole('button', { name: 'メニューを開く', exact: true });
  if (await page.getByRole('button', { name: 'メニューを開く', exact: true, includeHidden: true }).count()) {
    await expect(menuButton).toBeVisible();
    await expect(page.getByRole('navigation', { name: '業務メニュー', exact: true, includeHidden: true })).toBeHidden();
  }
  await expect(page.getByRole('navigation', { name: /^(業務メニュー|勤怠・給与のメニュー)$/ })).toBeVisible();
  await expect(page).toHaveURL(url => url.pathname === '/app/attendance-v2/' + section);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function officeSettings(admin: Page, name: string) {
  await openAttendanceSettings(admin, '運用');
  const confirm = admin.getByRole('switch', { name: 'この事業所を単独の雇用主として給与を計算する' });
  await expect(confirm).not.toBeChecked();
  await confirm.check();
  await admin.getByRole('button', { name: '運用設定を保存' }).click();
  await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
  await admin.reload();
  await expect(confirm).toBeChecked();
  await admin.getByRole('link', { name: '職員の所属・在籍を確認' }).click();
  await admin.getByRole('combobox', { name: '職員', exact: true }).click();
  await admin.getByRole('option', { name, exact: true }).click();
  await admin.getByLabel('入職日').fill(day);
  await admin.getByRole('button', { name: '職員の設定を保存' }).click();
  await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
  await admin.getByRole('link', { name: '勤怠・給与設定へ' }).click();
}

test('通常ログインから提供・内勤・実給与期の締め、明細の公開と訂正、差額CSVまで', async ({ browser, page }) => {
  test.setTimeout(480_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const employee = generateUser();
  const work = { name: employee.name, start: day, end, day };
  const pay = { name: employee.name, month: '2026-12', start: '2026-11-16', end, effectiveFrom: day, hourlyYen: 1200 };
  const ownerContext = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await ownerContext.newPage();
    await test.step('通常の事業所・名簿と職務を設定し、別セッションでログイン', async () => {
      await setupNewOrg(admin, owner);
      await inviteWorker(admin, page, employee);
      await enter(admin, owner, 'work');
      await enter(page, employee, 'me');
      await expect(page.getByRole('link', { name: /給与管理|勤怠管理|勤怠・給与設定|^設定$/ })).toHaveCount(0);
      await page.getByRole('link', { name: '外部連携の確認・停止' }).click();
      await expect(page.getByText('個別資料の照会許可や確認待ちはありません。', { exact: true })).toBeVisible();
      await clickMenu(page, 'マイ勤怠');
      await expect(page.getByRole('link', { name: '自分の給与明細' })).toBeVisible();
    });
    await test.step('通常設定と期間を登録し、提供記録と内勤を勤務に一度ずつ反映', async () => {
      await officeSettings(admin, work.name);
      await setupWorkRules(admin, work);
      await configurePayroll(admin, pay, true);
      await submitSources(page);
      await approveVisit(admin, work.name);
      await verifyWorkSeconds(admin, work, 3600, 'pending');
      await approveInternal(admin, work, true);
      await verifyWorkSeconds(admin, work, 7200);
      await sealWork(admin, work);
      await chooseWorkMode(admin, '日々の確認');
      await admin.getByRole('button', { name: '対応事項へ戻る', exact: true }).click();
      await expect(admin.getByText(/^(日々の確認は完了しました|表示中の対応事項はありません)$/)).toBeVisible();
      await expect(admin.getByRole('list', { name: '対応事項', exact: true })).toHaveCount(0);
    });
    await test.step('15日締め、確定・CSVと本人公開を分離', async () => {
      await confirmPayroll(admin, pay, 1, 2400);
      await readOwnPayroll(page, pay, []);
      const first = await downloadPayroll(admin, pay, 1);
      expect(first).toMatchObject({ seconds: 7200, amount: 2400 });
      await readOwnPayroll(page, pay, []);
      await publishPayroll(admin, pay, 1);
      await readOwnPayroll(page, pay, [{ revision: 1, gross: 2400 }]);
      await correctAndResealWork(admin, work);
      await verifyWorkSeconds(admin, work, 8100);
      await confirmPayroll(admin, pay, 2, 2700);
      await readOwnPayroll(page, pay, [{ revision: 1, gross: 2400, previous: true }]);
      await expect(page.getByText(/2,700円|差額.*300円/)).toHaveCount(0);
      await publishPayroll(admin, pay, 2);
      await readOwnPayroll(page, pay, [
        { revision: 1, gross: 2400, previous: true }, { revision: 2, gross: 2700, difference: 300 },
      ]);
      const diff = await downloadPayroll(admin, pay, 2);
      expect(diff).toMatchObject({ seconds: 900, amount: 300, priorRecordId: first.recordId });
      expect(diff.recordId).not.toBe(first.recordId);
      const repeat = await downloadPayroll(admin, pay, 2, true);
      expect(repeat).toEqual(diff);
    });
    await test.step('原本と確定明細がある職員はアーカイブへ案内し、本人の明細を保つ', async () => {
      await clickMenu(admin, 'スタッフ(名簿)管理');
      await admin.getByRole('button', { name: employee.name + 'の職員詳細' }).click();
      const remove = admin.getByRole('button', { name: employee.name + 'を名簿から削除' });
      await remove.click();
      await admin.getByRole('button', { name: '削除する', exact: true }).click();
      await expect(admin.getByText(/過去の記録を確認できるよう/)).toBeVisible();
      await admin.reload();
      await expect(remove).toBeVisible();
      await readOwnPayroll(page, pay, [
        { revision: 1, gross: 2400, previous: true }, { revision: 2, gross: 2700, difference: 300 },
      ]);
    });
  } finally {
    await ownerContext.close();
  }
});

test('給与の設定前に非勤務日の申告漏れを本人が申請し、差戻しと再申請を経て勤怠に反映する', async ({ browser, page }) => {
  test.setTimeout(330_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const employee = generateUser();
  const work = { name: employee.name, day, start: day, end: '2026-12-15' };
  const ownerContext = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await ownerContext.newPage();
    await setupNewOrg(admin, owner);
    await inviteWorker(admin, page, employee);
    await enter(admin, owner, 'work');
    await setupWorkRules(admin, work);
    await logout(admin);
    await login(admin, owner.email, owner.password);
    await exerciseNonworkCorrection(admin, page, work);
  } finally {
    await ownerContext.close();
  }
});
