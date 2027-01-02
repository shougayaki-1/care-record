import { expect, test } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { acceptTerms, clickMenu, generateUser, login, logout, registerStaff, setupNewOrg, signUp } from './helpers';
import { configurePayroll, exercisePayrollBatch, openPayroll } from './helpers/normal-payroll';
import { openAttendanceSettings, openWork, setupWorkRules, sealWork, openWorkDisclosure, chooseWorkDay } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

test('選択した2人のうち別担当の訂正が入った1人だけ確定を保留し、再確認後に2人へ一括公開', async ({ browser, page }) => {
  test.setTimeout(480_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const employee = generateUser();
  const period = { month: '2026-12', start: '2026-11-16', end: '2026-12-16', effectiveFrom: '2026-12-14' };
  const first = { name: owner.name, hourlyYen: 1200, ...period };
  const second = { name: employee.name, hourlyYen: 1500, ...period };
  const work = { day: period.effectiveFrom, start: period.effectiveFrom, end: period.end };
  const context = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await context.newPage();
    await test.step('通常の招待と職員別の給与管理権限を設定', async () => {
      await setupNewOrg(admin, owner);
      await registerStaff(admin, owner.name, owner.email);
      await registerStaff(admin, employee.name);
      await clickMenu(admin, 'アカウント・権限管理');
      await admin.getByRole('button', { name: '新しい人を招待', exact: true }).click();
      const invitation = admin.getByRole('dialog', { name: '新しいアカウントの招待' });
      await invitation.getByLabel('招待する人の名前').fill(employee.name);
      await invitation.getByLabel('招待先メールアドレス').fill(employee.email);
      await invitation.getByLabel('スタッフ名簿との紐付け').click();
      await admin.getByRole('option', { name: new RegExp(employee.name) }).click();
      await invitation.getByRole('button', { name: '招待リンクを発行' }).click();
      const invite = new URL(await invitation.locator('input[value^="http"]').inputValue());
      expect(invite.origin).toBe(e2eAppOrigin);
      expect(invite.pathname).toBe('/join');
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
      await page.getByRole('button', { name: '参加する' }).click();
      await expect(page).toHaveURL(/\/app\/record$/);
      await admin.reload();
      await admin.getByRole('link', { name: '勤怠・給与の権限', exact: true }).click();
      await admin.getByRole('combobox', { name: 'アカウント', exact: true }).click();
      await admin.getByRole('option', { name: new RegExp(employee.name + '|' + employee.email) }).click();
      await admin.getByRole('combobox', { name: '給与管理', exact: true }).click();
      await admin.getByRole('option', { name: new RegExp('職員.+' + employee.name) }).click();
      await admin.keyboard.press('Escape');
      await admin.getByRole('button', { name: '権限を保存' }).click();
      await expect(admin.getByRole('button', { name: '勤怠・給与の担当をすべて解除' })).toBeVisible();
      await logout(page);
      await login(page, employee.email, employee.password);
    });
    await test.step('両名の在籍期間と契約、実働1時間と非勤務日を登録し、各期間を締める', async () => {
      await openAttendanceSettings(admin, '運用');
      await admin.getByRole('switch', { name: 'この事業所を単独の雇用主として給与を計算する' }).check();
      await admin.getByRole('button', { name: '運用設定を保存' }).click();
      await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
      await admin.getByRole('link', { name: '職員の所属・在籍を確認' }).click();
      for (const { name } of [first, second]) {
        await admin.getByRole('combobox', { name: '職員', exact: true }).click();
        await admin.getByRole('option', { name, exact: true }).click();
        await admin.getByLabel('入職日').fill(period.effectiveFrom);
        await admin.getByRole('button', { name: '職員の設定を保存' }).click();
        await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
        await admin.reload();
      }
      await admin.getByRole('link', { name: '勤怠・給与設定へ' }).click();
      await setupWorkRules(admin, { ...work, name: first.name });
      for (const target of [first, second]) {
        await configurePayroll(admin, target);
        const days = { ...work, name: target.name };
        await openWork(admin, days);
        await openWorkDisclosure(admin, '勤務の補完・訂正');
        await admin.getByLabel(/^開始時刻/).fill('09:00:00');
        await admin.getByLabel(/^終了時刻/).fill('10:00:00');
        await admin.getByLabel(/^補完・訂正の理由/).fill('合成試験　研修参加の1時間');
        await admin.getByRole('button', { name: '勤務を追加', exact: true }).click();
        await expect(admin.getByTestId('day-worked')).toHaveText('実働 1時間');
        await sealWork(admin, days);
      }
    });
    await test.step('給与期間を選んだ全職員の一覧から一人の勤務を確認し、同じ一覧へ戻る', async () => {
      const dialog = await openPayroll(admin, first);
      await dialog.getByRole('button', { name: '一覧へ戻る' }).click();
      const staff = admin.getByRole('combobox', { name: /^職員/ });
      const range = admin.getByRole('combobox', { name: /^給与期間/ });
      await staff.click();
      await admin.getByRole('option', { name: '担当する全職員', exact: true }).click();
      const open = admin.getByTestId('payroll-open-detail').and(admin.getByRole('button', { name: /.+/ }));
      await expect(open).toHaveCount(2);
      await open.first().click();
      const selected = await admin.getByRole('heading', { name: /の給与$/ }).innerText();
      await admin.getByRole('link', { name: '勤怠・締めを確認' }).click();
      await expect(admin).toHaveURL(url => url.pathname === '/app/attendance-v2/work'
        && url.searchParams.get('start') === period.effectiveFrom && url.searchParams.get('end') === period.end);
      await expect(admin.getByText('締め済み（第1版）', { exact: true })).toBeVisible();
      await chooseWorkDay(admin, period.effectiveFrom);
      await expect(admin.getByTestId('day-worked')).toHaveText('実働 1時間');
      await admin.getByRole('link', { name: '給与管理へ戻る' }).click();
      const restored = admin.getByRole('region', { name: selected, exact: true });
      await expect(restored.getByText('給与期間　2026-11-16 ～ 2026-12-15')).toBeVisible();
      await restored.getByRole('button', { name: '一覧へ戻る' }).click();
      await expect(staff).toHaveText('担当する全職員');
      await expect(range).toHaveText('2026-11-16 ～ 2026-12-15');
      await expect(open).toHaveCount(2);
    });
    await test.step('一括処理の直前訂正、未変更行だけの確定、再確認後の一括公開と本人別の再読', async () => {
      await exercisePayrollBatch(admin, page, first, second);
    });
  } finally {
    await context.close();
  }
});
