import { expect, test, type Page } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { acceptTerms, clickMenu, generateUser, login, logout, registerClient, registerStaff, setupNewOrg, signUp } from './helpers';
import { approveInternal, correctAndResealWork, exerciseNonworkCorrection, sealWork, setupWorkRules, verifyWorkSeconds } from './helpers/normal-work';
import { configurePayroll, confirmPayroll, downloadPayroll, publishPayroll, readOwnPayroll } from './helpers/normal-payroll';

test.use({ timezoneId: 'Asia/Tokyo' });
type User = ReturnType<typeof generateUser>;
const day = '2026-12-14';
const end = '2026-12-16';
const client = '合成 利用者';

async function inviteWorker(admin: Page, page: Page, employee: User) {
  await registerClient(admin, client);
  await registerStaff(admin, employee.name);
  await clickMenu(admin, 'アカウント・権限管理');
  await admin.getByRole('tab', { name: 'ロール' }).click();
  await admin.getByRole('button', { name: 'ロールを作成' }).click();
  const role = admin.getByRole('dialog', { name: '新規ロール作成' });
  await role.getByLabel('ロール名').fill('記録の提出');
  // Only ordinary source operations. No attendance, payroll, approval or
  // special setup privileges, prebuilt cases, receipts or salary records.
  for (const scope of ['記録の閲覧', '記録の作成', '内勤の閲覧', '内勤の作成']) {
    await role.getByRole('group', { name: scope, exact: true }).filter({ visible: true })
      .getByRole('button', { name: '全体', exact: true }).click();
  }
  await role.getByRole('button', { name: '作成', exact: true }).click();
  await expect(admin.getByText('ロールを作成しました')).toBeVisible();
  await admin.getByRole('tab', { name: 'アカウント' }).click();
  await admin.getByRole('button', { name: '新しい人を招待', exact: true }).click();
  const invitation = admin.getByRole('dialog', { name: '新しいアカウントの招待' });
  await invitation.getByText('記録の提出', { exact: true }).click();
  await invitation.getByLabel('招待する人の名前').fill(employee.name);
  await invitation.getByLabel('招待先メールアドレス').fill(employee.email);
  await invitation.getByLabel('スタッフ名簿との紐付け').click();
  await admin.getByRole('option', { name: new RegExp(employee.name) }).click();
  await invitation.getByRole('button', { name: '招待リンクを発行' }).click();
  const invite = new URL(await invitation.locator('input[value^="http"]').inputValue());
  expect(invite.origin).toBe(e2eAppOrigin);
  expect(invite.pathname).toBe('/join');
  await invitation.getByRole('button', { name: '閉じる' }).click();
  await page.goto(invite.toString());
  await page.getByRole('button', { name: '新規登録して参加' }).click();
  await signUp(page, employee.email, employee.password);
  await acceptTerms(page);
  const welcome = page.getByText('ようこそ！');
  const join = page.getByRole('heading', { name: '事業所に参加' });
  await expect(welcome.or(join).first()).toBeVisible({ timeout: 30_000 });
  if (await welcome.isVisible()) {
    await page.getByLabel('氏名').fill(employee.name);
    await page.getByRole('button', { name: '次へ進む' }).click();
  }
  await expect(join).toBeVisible();
  await page.getByRole('button', { name: '参加する' }).click();
  await expect(page).toHaveURL(/\/app\/record$/);
}

async function enter(page: Page, user: User, section: 'work' | 'me') {
  await logout(page);
  await login(page, user.email, user.password);
  await clickMenu(page, '勤怠・給与');
  await expect(page).toHaveURL(url => url.pathname === '/app/attendance-v2/' + section);
  await expect(page.getByRole('navigation', { name: '勤怠・給与のメニュー' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function officeSettings(admin: Page, name: string) {
  await admin.getByRole('link', { name: '勤怠・給与設定', exact: true }).click();
  const confirm = admin.getByRole('switch', { name: 'この事業所を単独の雇用主として給与を計算する' });
  await expect(confirm).not.toBeChecked();
  await confirm.check();
  await admin.getByRole('button', { name: '運用設定を保存' }).click();
  await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
  await admin.reload();
  await expect(confirm).toBeChecked();
  await admin.getByRole('link', { name: '所属・在籍期間と勤怠の対象' }).click();
  await admin.getByRole('combobox', { name: '職員', exact: true }).click();
  await admin.getByRole('option', { name, exact: true }).click();
  await admin.getByLabel('入職日').fill(day);
  await admin.getByRole('button', { name: '職員の設定を保存' }).click();
  await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
  await admin.getByRole('link', { name: '勤怠・給与設定へ' }).click();
}

async function submitSources(page: Page) {
  await clickMenu(page, '記録を作成');
  await page.getByText(client + ' 様', { exact: true }).click();
  await page.getByLabel('開始日時', { exact: true }).fill(day + 'T10:00');
  await page.getByLabel('終了日時', { exact: true }).fill(day + 'T11:00');
  await page.getByLabel('サービス提供').fill('1');
  await page.getByLabel('精算額').fill('0');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await page.getByRole('button', { name: '送信する', exact: true }).click();
  await expect(page.getByText('記録を送信しました')).toBeVisible({ timeout: 20_000 });
  await clickMenu(page, '内勤を記録');
  await page.getByRole('button', { name: '内勤を記録', exact: true }).click();
  const internal = page.getByRole('dialog', { name: '内勤を記録', exact: true });
  await internal.getByLabel('件名').fill('合成 連絡会議');
  await internal.getByLabel('開始日時').fill(day + 'T13:00');
  await internal.getByLabel('終了日時').fill(day + 'T14:00');
  await internal.getByRole('button', { name: '保存', exact: true }).click();
  await expect(internal).toBeHidden();
  await page.reload();
  await page.locator('main input[type="month"]').fill(day.slice(0, 7));
  await expect(page.getByText('合成 連絡会議', { exact: true })).toHaveCount(1);
}

async function approveVisit(admin: Page, name: string) {
  await clickMenu(admin, '未承認・差戻し');
  await expect(admin.getByText('承認待ち', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(admin.getByText(name, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await admin.getByRole('button', { name: '詳細' }).first().click();
  await expect(admin.getByText('記録の確認・承認')).toBeVisible();
  await admin.getByRole('button', { name: '承認', exact: true }).click();
  await admin.getByRole('button', { name: '承認する' }).click();
  await expect(admin.getByText('承認しました')).toBeVisible();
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
      await expect(page.getByRole('link', { name: /給与管理|勤怠管理|勤怠・給与設定/ })).toHaveCount(0);
      await page.getByRole('link', { name: '外部連携の確認・停止' }).click();
      await expect(page.getByText('現在、照会できる資料や確認待ちの許可はありません。')).toBeVisible();
      await page.getByRole('link', { name: 'マイ勤怠', exact: true }).click();
      await expect(page.getByRole('link', { name: '自分の給与明細' })).toBeVisible();
    });
    await test.step('通常設定と期間を登録し、提供記録と内勤を勤務に一度ずつ反映', async () => {
      await officeSettings(admin, work.name);
      await setupWorkRules(admin, work);
      await configurePayroll(admin, pay);
      await submitSources(page);
      await approveVisit(admin, work.name);
      await verifyWorkSeconds(admin, work, 3600, 'pending');
      await approveInternal(admin, work);
      await verifyWorkSeconds(admin, work, 7200);
      await sealWork(admin, work);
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
