import { expect, test } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { acceptTerms, clickMenu, generateUser, login, logout, registerStaff, setupNewOrg, signUp } from './helpers';
import { configurePayroll, exercisePayrollBatch, openPayroll, choosePayrollFilter, savePayrollConditions } from './helpers/normal-payroll';
import { dateShift } from '../src/features/attendance/work/format';
import { openAttendanceSettings, openWork, setupWorkRules, confirmNonworkDays, openWorkDisclosure, chooseWorkDay } from './helpers/normal-work';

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
  // Different closing days in the same closing month, with actual
  // employment beginning on the same day. The amounts remain unchanged.
  const second = { ...period, name: employee.name, hourlyYen: 1500, start: '2026-11-17', end: '2026-12-17' };
  const work = { day: period.effectiveFrom, start: period.effectiveFrom, end: period.end };
  let addedStaffId: string | null = null;
  const context = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await context.newPage();
    await test.step('新規職員の登録直後に同じIDの在籍・給与条件を設定し、通常の招待と担当権限を設定', async () => {
      await setupNewOrg(admin, owner);
      await openAttendanceSettings(admin, '運用');
      await admin.getByRole('switch', { name: 'この事業所を単独の雇用主として給与を計算する' }).check();
      await admin.getByRole('button', { name: '運用設定を保存' }).click();
      await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
      await registerStaff(admin, owner.name, owner.email);
      await registerStaff(admin, employee.name);
      await expect(admin.getByRole('heading', { name: employee.name, exact: true })).toBeVisible();
      await expect(admin.getByRole('region', { name: '登録後の設定', exact: true })).toBeVisible();
      const staffId = new URL(admin.url()).searchParams.get('staff');
      addedStaffId = staffId;
      expect(staffId).toMatch(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u);
      await admin.getByRole('button', { name: '所属・在籍を設定', exact: true }).click();
      await expect(admin).toHaveURL(url => url.pathname === '/app/staff' && url.searchParams.get('staff') === staffId
        && url.searchParams.get('pane') === 'employment');
      await admin.getByLabel('入職日').fill(second.effectiveFrom);
      await admin.getByRole('button', { name: '職員の設定を保存', exact: true }).click();
      await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
      await expect(admin.getByLabel('入職日')).toHaveValue(second.effectiveFrom);
      await admin.getByRole('tab', { name: '基本情報', exact: true }).click();
      await admin.getByRole('button', { name: '給与条件を確認', exact: true }).click();
      await expect(admin).toHaveURL(url => url.pathname === '/app/staff' && url.searchParams.get('staff') === staffId
        && url.searchParams.get('pane') === 'payroll');
      await expect(admin.getByRole('heading', { name: employee.name + 'の給与条件', exact: true })).toBeVisible();
      await savePayrollConditions(admin, second);
      await admin.reload();
      await expect(admin).toHaveURL(url => url.pathname === '/app/staff' && url.searchParams.get('staff') === staffId
        && url.searchParams.get('pane') === 'payroll');
      await expect(admin.getByRole('heading', { name: employee.name + 'の給与条件', exact: true })).toBeVisible();
      await expect(admin.getByLabel(/^時給（円）/)).toHaveValue(String(second.hourlyYen));
      await expect(admin.getByLabel('適用開始日').filter({ visible: true })).toHaveValue(second.effectiveFrom);
      await expect(admin.getByRole('combobox', { name: /^締日/ })).toContainText('16日');
      await expect(admin.getByRole('heading', { name: '設定の変更履歴' })).toBeVisible();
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
    await test.step('両名の在籍期間と異なる締日、各1時間の実働と非勤務日を登録', async () => {
      await openAttendanceSettings(admin, '運用');
      await expect(admin.getByRole('switch', { name: 'この事業所を単独の雇用主として給与を計算する' })).toBeChecked();
      await admin.getByRole('link', { name: '職員の所属・在籍を確認' }).click();
      for (const { name } of [first, second]) {
        await admin.getByRole('combobox', { name: '職員', exact: true }).click();
        await admin.getByRole('option', { name, exact: true }).click();
        if (name === first.name) {
          await admin.getByLabel('入職日').fill(period.effectiveFrom);
          await admin.getByRole('button', { name: '職員の設定を保存' }).click();
          await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
        }
        await expect(admin.getByLabel('入職日')).toHaveValue(period.effectiveFrom);
        await admin.reload();
      }
      await admin.getByRole('link', { name: '勤怠・給与設定へ' }).click();
      await setupWorkRules(admin, { ...work, name: first.name });
      await configurePayroll(admin, first);
      for (const target of [first, second]) {
        const days = { ...work, name: target.name, end: target.end };
        await openWork(admin, days);
        await openWorkDisclosure(admin, '勤務の補完・訂正');
        await admin.getByLabel(/^開始時刻/).fill('09:00:00');
        await admin.getByLabel(/^終了時刻/).fill('10:00:00');
        await admin.getByLabel(/^補完・訂正の理由/).fill('合成試験　研修参加の1時間');
        await admin.getByRole('button', { name: '勤務を追加', exact: true }).click();
        await expect(admin.getByTestId('day-worked')).toHaveText('実働 1時間');
        await confirmNonworkDays(admin, days);
      }
    });
    await test.step('別々の給与期間からそれぞれの実期間だけを締め、元の全職員・期間一覧へ戻る', async () => {
      const staff = admin.getByRole('combobox', { name: /^職員/ });
      const range = admin.getByRole('combobox', { name: /^給与期間/ });
      const open = admin.getByTestId('payroll-open-detail').and(admin.getByRole('button', { name: /.+/ }));
      for (const target of [first, second]) {
        const dialog = await openPayroll(admin, target);
        await dialog.getByRole('button', { name: '一覧へ戻る' }).click();
        // The period filter alone must differentiate these two employees.
        await choosePayrollFilter(admin, '担当する全職員');
        const nominal = target.start + ' ～ ' + dateShift(target.end, -1);
        await expect(range).toHaveText(nominal);
        await expect(open).toHaveCount(1);
        await open.click();
        await expect(dialog.getByRole('heading', { name: target.name + 'の給与', exact: true })).toBeVisible();
        const selected = new URL(admin.url()).searchParams.get('payrollRow')!;
        expect(selected.split('/').slice(2)).toEqual([target.start, target.end]);
        if (target.name === second.name) expect(selected.split('/')[0]).toBe(addedStaffId);
        else expect(selected.split('/')[0]).not.toBe(addedStaffId);
        await dialog.getByRole('link', { name: '勤怠・締めを確認' }).click();
        await expect(admin).toHaveURL(url => url.pathname === '/app/attendance-v2/work'
          && url.searchParams.get('staff') === selected.split('/')[0]
          && url.searchParams.get('start') === target.effectiveFrom && url.searchParams.get('end') === target.end);
        await expect(admin.getByTestId('work-total')).toHaveText('対象期間の実働 1時間');
        const seal = admin.getByRole('button', { name: '勤務を締める', exact: true });
        await seal.click();
        const confirm = admin.getByRole('dialog');
        await expect(confirm).toContainText(target.name);
        await expect(confirm).toContainText(target.effectiveFrom + '〜' + dateShift(target.end, -1));
        await expect(confirm).toContainText('実働 1時間');
        await confirm.getByRole('button', { name: '締めを確定', exact: true }).click();
        await expect(admin.getByText('締め済み（第1版）', { exact: true })).toBeVisible();
        await admin.reload();
        await expect(admin.getByText('締め済み（第1版）', { exact: true })).toBeVisible();
        await expect(admin.getByText(/現在の締め.*第1版.*実働 1時間/)).toBeVisible();
        await chooseWorkDay(admin, target.effectiveFrom);
        await expect(admin.getByTestId('day-worked')).toHaveText('実働 1時間');
        await admin.getByRole('link', { name: '給与管理へ戻る' }).click();
        await expect(dialog.getByText('給与期間　' + nominal)).toBeVisible();
        await expect(admin).toHaveURL(url => url.searchParams.get('payrollRow') === selected);
        await dialog.getByRole('button', { name: '一覧へ戻る' }).click();
        await expect(staff).toHaveValue('担当する全職員');
        await expect(range).toHaveText(nominal);
        await expect(open).toHaveCount(1);
      }
      await range.click();
      await admin.getByRole('option', { name: 'すべての期間', exact: true }).click();
      await expect(open).toHaveCount(2);
    });
    await test.step('一括処理の直前訂正、未変更行だけの確定、再確認後の一括公開と本人別の再読', async () => {
      await exercisePayrollBatch(admin, page, first, second);
    });
  } finally {
    await context.close();
  }
});
