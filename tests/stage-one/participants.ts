import { expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { acceptTerms, clickMenu, generateUser, registerClient, registerStaff, setupNewOrg, signUp } from '../helpers';
import { prepare } from './isolated';
import type { Mode } from './ledger';

const participant = () => ({ ...generateUser(), password: randomBytes(24).toString('hex') + 'Aa1!' });
export const beneficiary = '第一段階 合成利用者';

// Same invitation, ordinary records role, and roster binding as integration-flow.
// The independent reviewer is a different human fixture on a second browser.
export async function participants(admin: Page, page: Page, mode: Mode, draft: boolean) {
  const owner = participant(), worker = participant();
  const role = '合成 記録スタッフ';
  await setupNewOrg(admin, owner);
  await registerClient(admin, beneficiary);
  await registerStaff(admin, worker.name);
  await clickMenu(admin, 'アカウント・権限管理');
  await admin.getByRole('tab', { name: 'ロール' }).click();
  await admin.getByRole('button', { name: 'ロールを作成' }).click();
  const dialog = admin.getByRole('dialog', { name: '新規ロール作成' });
  await dialog.getByLabel('ロール名').fill(role);
  const record = dialog.getByRole('row', { name: /^記録/ });
  const controls = await record.isVisible() ? record : dialog.getByRole('heading', { name: '記録' }).locator('..');
  for (const index of draft ? [0, 1, 2] : [0, 1]) await controls.getByRole('button', { name: '全体' }).nth(index).click();
  await dialog.getByRole('button', { name: '作成', exact: true }).click();
  await expect(admin.getByText('ロールを作成しました')).toBeVisible();
  await admin.getByRole('tab', { name: 'アカウント' }).click();
  await admin.getByRole('button', { name: '新しい人を招待' }).click();
  const invitation = admin.getByRole('dialog', { name: '新しいアカウントの招待' });
  await invitation.getByText(role, { exact: true }).click();
  await invitation.getByLabel('招待する人の名前').fill(worker.name);
  await invitation.getByLabel('招待先メールアドレス').fill(worker.email);
  await invitation.getByLabel('スタッフ名簿との紐付け').click();
  await admin.getByRole('option', { name: new RegExp(worker.name) }).click();
  await invitation.getByRole('button', { name: '招待リンクを発行' }).click();
  const invitationUrl = new URL(await invitation.locator('input[value^="http"]').inputValue());
  if (invitationUrl.origin !== 'http://127.0.0.1:3000' || invitationUrl.pathname !== '/join') {
    throw new Error('Unexpected invitation target');
  }
  await page.goto(invitationUrl.href);
  await page.getByRole('button', { name: '新規登録して参加' }).click();
  await signUp(page, worker.email, worker.password);
  await acceptTerms(page);
  const welcome = page.getByText('ようこそ！');
  const join = page.getByRole('heading', { name: '事業所に参加' });
  await expect(welcome.or(join).first()).toBeVisible({ timeout: 30_000 });
  if (await welcome.isVisible()) {
    await page.getByLabel('氏名').fill(worker.name);
    await page.getByRole('button', { name: '次へ進む' }).click();
  }
  await expect(join).toBeVisible();
  await expect(page.getByText(owner.orgName)).toBeVisible();
  await page.getByRole('button', { name: '参加する' }).click();
  await page.waitForURL('**/app/record');
  await admin.goto('/app/record');
  const db = prepare(owner.orgName, worker.name, beneficiary, mode);
  await page.reload();
  await expect(page.getByText(beneficiary + ' 様', { exact: true })).toBeVisible();
  return { db, workerLabel: worker.name };
}

export async function approve(admin: Page, count: number) {
  await clickMenu(admin, '未承認・差戻し');
  await expect(admin.getByText('検索結果: ' + count + ' 件', { exact: true })).toBeVisible();
  // Selection is committed only after loadAll() resolves. A synchronous
  // check() expects the controlled checkbox to toggle before that read.
  const all = admin.getByRole('checkbox', { name: 'すべての記録を選択', exact: true });
  await expect(all).not.toBeChecked();
  await all.click();
  await expect(all).toBeChecked();
  await expect(admin.getByText(count + ' 件選択中', { exact: true })).toBeVisible();
  await admin.getByRole('button', { name: '一括承認', exact: true }).click();
  const confirmation = admin.getByRole('dialog');
  await expect(confirmation.getByText(count + '件を一括承認しますか？', { exact: true })).toBeVisible();
  await confirmation.getByRole('button', { name: '承認する', exact: true }).click();
  await expect(admin.getByText('一括承認しました', { exact: true })).toBeVisible();
}
