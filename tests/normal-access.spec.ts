import { expect, test } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { acceptTerms, clickMenu, generateUser, registerStaff, setupNewOrg, signUp } from './helpers';

test('owner grants and revokes separate scopes after an ordinary invitation and staff group edit', async ({ browser, page }) => {
  test.slow();
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const employee = generateUser();
  const ownerContext = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize() });
  try {
    const admin = await ownerContext.newPage();
    await setupNewOrg(admin, owner);
    const unused = generateUser().name;
    await registerStaff(admin, unused);
    // 保存後は登録した職員の詳細へ移るため、スマートフォンでは名簿の行が隠れる。
    await expect(admin.getByRole('heading', { name: unused, exact: true })).toBeVisible();
    // スマートフォン幅では追加通知が画面下部の削除操作に重なり、
    // マウスが重なると自動で閉じないため、表示中なら通常の閉じる操作を行う。
    const added = admin.getByRole('alert').filter({ hasText: '追加しました' });
    if (await added.isVisible()) {
      await added.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(added).toBeHidden();
    }
    await admin.getByRole('button', { name: unused + 'を名簿から削除', exact: true }).click();
    await admin.getByRole('button', { name: '削除する', exact: true }).click();
    await expect(admin.getByText('削除しました', { exact: true })).toBeVisible();
    await admin.reload();
    await expect(admin.getByText('現場スタッフ名簿')).toBeVisible();
    await expect(admin.getByText(unused, { exact: true })).toHaveCount(0);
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

    await admin.getByRole('link', { name: '勤怠・給与の権限', exact: true }).click();
    await admin.getByRole('link', { name: '職員の所属を設定' }).click();
    const choose = async (label: string, option: string | RegExp) => {
      await admin.getByRole('combobox', { name: label, exact: true }).click();
      await admin.getByRole('option', { name: option, exact: true }).click();
      await admin.keyboard.press('Escape');
    };
    await choose('職員', employee.name);
    await expect(admin.getByText('ログインアカウント', { exact: true })).toBeVisible();
    await expect(admin.locator('dd').filter({ hasText: new RegExp(employee.email + '|' + employee.name) })).toHaveCount(1);
    await expect(admin.getByText(/名簿に紐付け直した/)).toHaveCount(0);
    await admin.getByLabel('所属名').fill('東地区');
    await admin.getByRole('button', { name: '所属を追加', exact: true }).click();
    await expect(admin.getByLabel('所属名')).toHaveValue('');
    await choose('所属 指定なし', '東地区');
    await admin.getByLabel('入職日').fill('2024-02-29');
    await admin.getByRole('button', { name: '職員の設定を保存' }).click();
    await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
    await admin.reload();
    await choose('職員', employee.name);
    await expect(admin.getByLabel('入職日')).toHaveValue('2024-02-29');
    await expect(admin.getByRole('combobox', { name: '所属 東地区', exact: true })).toHaveText('東地区');
    await admin.getByRole('link', { name: '所属ごとの担当権限を設定' }).click();
    const employeeName = new RegExp(employee.email + '|' + employee.name);
    await choose('アカウント', employeeName);
    const revoke = admin.getByRole('button', { name: '勤怠・給与の担当をすべて解除' });
    await expect(revoke).toHaveCount(0);
    await choose('給与管理', /職員.+User /);
    await choose('勤怠管理', /所属.+東地区/);
    await admin.getByRole('button', { name: '権限を保存' }).click();
    await expect(revoke).toBeVisible();
    await admin.reload();
    await choose('アカウント', employeeName);
    await expect(admin.getByText(/職員.+User /)).toBeVisible();
    await expect(admin.getByText(/所属.+東地区/)).toBeVisible();
    await page.goto('/app/accounts/attendance');
    await expect(page.getByText('この画面を表示する権限がありません。')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'アカウント' })).toHaveCount(0);
    await revoke.click();
    await expect(admin.getByText('保存後の内容を読み込みました。')).toBeVisible();
    await admin.reload();
    await choose('アカウント', employeeName);
    await expect(admin.getByRole('button', { name: '権限を保存' })).toBeVisible();
    await expect(revoke).toHaveCount(0);
    await expect(admin.getByText(/所属.+東地区/)).toHaveCount(0);

    // An upcoming rehire must not obscure the present assignment.
    await admin.getByRole('link', { name: '職員の所属を設定' }).click();
    await choose('職員', employee.name);
    const saveStaff = admin.getByRole('button', { name: '職員の設定を保存' });
    await admin.getByLabel('退職日（最終在籍日）').fill('2098-12-31');
    await saveStaff.click();
    await admin.getByRole('switch', { name: '再雇用として新しい在籍期間を追加' }).check();
    await admin.getByLabel(/^入職日/).fill('2099-02-01');
    await saveStaff.click();
    await expect(admin.getByRole('combobox', { name: /^在籍期間/ })).toHaveText(/2024-02-29/);
    await expect(admin.getByLabel('入職日')).toHaveValue('2024-02-29');
    await choose('所属 東地区', '指定なし');
    await saveStaff.click();
    await expect(admin.getByRole('button', { name: '職員の設定を保存' })).toBeEnabled();
    await admin.reload();
    await choose('職員', employee.name);
    await expect(admin.getByRole('combobox', { name: /^所属/ })).toHaveText('指定なし');
    await admin.getByRole('combobox', { name: /^在籍期間/ }).click();
    await admin.getByRole('option', { name: /^2099-02-01/ }).click();
    await expect(admin.getByRole('combobox', { name: /^所属/ })).toHaveText('東地区');
    await admin.getByRole('link', { name: 'スタッフ名簿へ' }).click();
    await admin.getByRole('button', { name: employee.name + 'の職員詳細' }).click();
    await admin.getByRole('button', { name: '名簿から隠す' }).click();
    await admin.getByRole('link', { name: '退職日と本人の連携を確認' }).click();
    await expect(admin.getByRole('combobox', { name: /^職員/ })).toHaveText(employee.name);
    await expect(admin.getByLabel('退職日（最終在籍日）')).toHaveValue('2098-12-31');
    await expect(admin.getByText('ログインアカウント', { exact: true })).toBeVisible();
    await expect(admin.locator('dd').filter({ hasText: new RegExp(employee.email + '|' + employee.name) })).toHaveCount(1);
  } finally {
    await ownerContext.close();
  }
});
