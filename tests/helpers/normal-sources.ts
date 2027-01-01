import { expect, type Page } from '@playwright/test';
import { e2eAppOrigin } from '../../scripts/e2e/rewrites.mjs';
import { acceptTerms, clickMenu, type generateUser, registerClient, registerStaff, signUp } from '../helpers';

export const day = '2026-12-14';
export const client = '合成 利用者';
export const internalTitle = '合成 連絡会議';

export async function inviteWorker(
  admin: Page, page: Page, employee: ReturnType<typeof generateUser>,
  access: 'sources' | 'internal-create' | 'internal-proxy' = 'sources',
) {
  const createOnly = access !== 'sources';
  if (!createOnly) await registerClient(admin, client);
  await registerStaff(admin, employee.name);
  await clickMenu(admin, 'アカウント・権限管理');
  await admin.getByRole('navigation', { name: '職員・アカウント管理' }).getByRole('link', { name: 'ロール・権限', exact: true }).click();
  await admin.getByRole('button', { name: 'ロールを作成' }).click();
  const role = admin.getByRole('dialog', { name: '新規ロール作成' });
  await role.getByLabel('ロール名').fill('記録の提出');
  // Only ordinary source operations. No attendance, payroll, approval or
  // special setup privileges, prebuilt cases, receipts or salary records.
  const permissions = createOnly ? ['内勤の作成'] : ['記録の閲覧', '記録の作成', '内勤の閲覧', '内勤の作成'];
  for (const scope of permissions) {
    await role.getByRole('group', { name: scope, exact: true }).filter({ visible: true })
      .getByRole('button', { name: access === 'internal-create' ? '担当' : '全体', exact: true }).click();
  }
  if (createOnly) {
    await expect(role.getByRole('group', { name: '内勤の閲覧', exact: true }).filter({ visible: true })
      .getByRole('button', { name: '×', exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  await role.getByRole('button', { name: '作成', exact: true }).click();
  await expect(admin.getByText('ロールを作成しました')).toBeVisible();
  await admin.getByRole('navigation', { name: '職員・アカウント管理' }).getByRole('link', { name: 'アカウント', exact: true }).click();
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

export async function submitSources(page: Page) {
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
  await internal.getByLabel('件名').fill(internalTitle);
  await internal.getByLabel('開始日時').fill(day + 'T13:00');
  await internal.getByLabel('終了日時').fill(day + 'T14:00');
  await internal.getByRole('button', { name: '保存', exact: true }).click();
  await expect(internal).toBeHidden();
  await page.reload();
  await page.locator('main input[type="month"]').fill(day.slice(0, 7));
  await expect(page.getByText(internalTitle, { exact: true })).toHaveCount(1);
}

export async function approveVisit(admin: Page, name: string) {
  await clickMenu(admin, '未承認・差戻し');
  await expect(admin.getByText('承認待ち', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(admin.getByText(name, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await admin.getByRole('button', { name: '詳細' }).first().click();
  await expect(admin.getByText('記録の確認・承認')).toBeVisible();
  await admin.getByRole('button', { name: '承認', exact: true }).click();
  await admin.getByRole('button', { name: '承認する' }).click();
  await expect(admin.getByText('承認しました')).toBeVisible();
}
