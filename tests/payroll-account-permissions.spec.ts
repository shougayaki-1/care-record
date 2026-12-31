import { expect, test } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { acceptTerms, clickMenu, generateUser, registerStaff, setupNewOrg, signUp } from './helpers';

test('owner grants, reloads and revokes explicit payroll account settings via the normal account screen', async ({ browser, page }) => {
  test.slow();
  const owner = generateUser();
  const employee = generateUser();
  const ownerContext = await browser.newContext({ baseURL: e2eAppOrigin });
  try {
    const admin = await ownerContext.newPage();
    await setupNewOrg(admin, owner);
    await registerStaff(admin, employee.name);
    await clickMenu(admin, 'アカウント・権限管理');
    await expect(admin.getByRole('main').getByText(owner.email, { exact: true }).filter({ visible: true })).toBeVisible();
    await admin.getByRole('button', { name: '新しい人を招待', exact: true }).click();
    const invitation = admin.getByRole('dialog', { name: '新しいアカウントの招待', exact: true });
    await invitation.getByLabel('招待する人の名前').fill(employee.name);
    await invitation.getByLabel('招待先メールアドレス').fill(employee.email);
    await invitation.getByLabel('スタッフ名簿との紐付け').click();
    await admin.getByRole('option', { name: new RegExp(employee.name) }).click();
    await invitation.getByRole('button', { name: '招待リンクを発行' }).click();
    const inviteUrl = new URL(await invitation.locator('input[value^="http"]').inputValue());
    expect(inviteUrl.origin).toBe(e2eAppOrigin);
    expect(inviteUrl.pathname).toBe('/join');
    await page.goto(inviteUrl.toString());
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
    await page.waitForURL('**/app/record');
    await admin.reload();
    await expect(admin.getByRole('main').getByText(employee.email, { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });

    const openPermission = async (level: string) => {
      await admin.getByRole('tab', { name: 'ロール管理' }).click();
      const picker = admin.getByRole('combobox', { name: 'アカウント', exact: true });
      const option = picker.getByRole('option').filter({ hasText: employee.email });
      await expect(option).toHaveCount(1);
      const membership = await option.getAttribute('value');
      if (!membership) throw new Error('Expected a current account membership.');
      await picker.selectOption(membership);
      await expect(admin.getByLabel('給与権限の種類')).toHaveValue(level);
    };
    await openPermission('none');
    await admin.getByLabel('給与権限の種類').selectOption('manage');
    await admin.getByRole('button', { name: '給与権限を保存' }).click();
    await expect(admin.getByText('給与権限を保存しました')).toBeVisible();
    await expect(admin.getByLabel('給与権限の種類')).toHaveValue('manage');
    await admin.reload();
    await openPermission('manage');
    await admin.getByLabel('給与権限の種類').selectOption('none');
    await admin.getByRole('button', { name: '給与権限を保存' }).click();
    await expect(admin.getByText('給与権限を保存しました')).toBeVisible();
    await admin.reload();
    await openPermission('none');
    await page.goto('/app/accounts');
    await expect(page.getByRole('heading', { name: '給与権限', exact: true })).toHaveCount(0);
  } finally {
    await ownerContext.close();
  }
});
