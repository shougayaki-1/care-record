import { expect, test, type Page } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { acceptTerms, clickMenu, generateUser, registerStaff, setupNewOrg, signUp } from './helpers';
import { day, inviteWorker } from './helpers/normal-sources';
import { addShift, openMine, select } from './helpers/normal-shift';
import { openWork, setupWorkRules, openWorkDisclosure, chooseWorkMode, chooseWorkDay } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

const end = '2026-12-15';
type User = ReturnType<typeof generateUser>;

// The other employee has the same ordinary role as the applicant, in the
// same office. Neither has approval rights or access to the other's balance.
async function inviteColleague(admin: Page, page: Page, colleague: User) {
  await registerStaff(admin, colleague.name);
  await clickMenu(admin, 'アカウント・権限管理');
  await admin.getByRole('button', { name: '新しい人を招待', exact: true }).click();
  const dialog = admin.getByRole('dialog', { name: '新しいアカウントの招待' });
  await dialog.getByText('記録の提出', { exact: true }).click();
  await dialog.getByLabel('招待する人の名前').fill(colleague.name);
  await dialog.getByLabel('招待先メールアドレス').fill(colleague.email);
  await select(admin, dialog.getByLabel('スタッフ名簿との紐付け'), new RegExp(colleague.name));
  await dialog.getByRole('button', { name: '招待リンクを発行' }).click();
  const invitation = new URL(await dialog.locator('input[value^="http"]').inputValue());
  expect(invitation.origin).toBe(e2eAppOrigin);
  expect(invitation.pathname).toBe('/join');
  await dialog.getByRole('button', { name: '閉じる' }).click();
  await page.goto(invitation.toString());
  await page.getByRole('button', { name: '新規登録して参加' }).click();
  await signUp(page, colleague.email, colleague.password);
  await acceptTerms(page);
  const welcome = page.getByText('ようこそ！');
  const join = page.getByRole('heading', { name: '事業所に参加' });
  await expect(welcome.or(join).first()).toBeVisible({ timeout: 30_000 });
  if (await welcome.isVisible()) {
    await page.getByLabel('氏名').fill(colleague.name);
    await page.getByRole('button', { name: '次へ進む' }).click();
  }
  await expect(join).toBeVisible();
  await page.getByRole('button', { name: '参加する' }).click();
  await expect(page).toHaveURL(/\/app\/record$/);
}

async function grant(admin: Page, employee: User) {
  await admin.getByRole('tab', { name: '休日・休暇・上限', exact: true }).click();
  await select(admin, admin.getByRole('combobox', { name: /^付与する職員/ }), new RegExp(employee.name));
  await select(admin, admin.getByRole('combobox', { name: /^休暇の種類/ }), '年次有給休暇');
  await admin.getByLabel(/^付与開始日/).fill(day);
  await admin.getByLabel(/^使用期限/).fill('2026-12-31');
  await admin.getByLabel(/^残数（分）/).fill('2400');
  await admin.getByLabel(/^1日分の換算（分）/).fill('480');
  await admin.getByRole('button', { name: '休暇を付与', exact: true }).click();
  const receipt = admin.getByText(new RegExp(employee.name + '.*年次有給休暇（有給）40時間.*' + day + '〜2026-12-31'));
  await expect(receipt).toBeVisible();
  await admin.reload();
  await expect(receipt).toBeVisible();
}

const record = (page: Page, state: string) => page.getByRole('group', { name: '休暇 ' + state, exact: true });
async function openReadbackHistory(page: Page, state: '確認済み' | '取消済み') {
  // Readback changes the day pin and remounts the history disclosure. Wait for
  // the new revision before opening it, rather than expanding the old DOM.
  await expect(page.getByRole('group', { name: '休暇 ' + state, exact: true, includeHidden: true })).toHaveCount(1);
  await openWorkDisclosure(page, '申請・打刻・訂正履歴');
  await expect(record(page, state)).toBeVisible();
}
const balance = (page: Page, days: number) =>
  page.getByText('年次有給休暇（有給） 残り' + days * 8 + '時間 2026-12-31まで', { exact: true });
const empty = (page: Page) => page.getByText('この日に使える休暇がありません。付与期間・残数を担当者に確認してください。');

test('勤務予定のある本人の有給休暇を5日から承認で4日、取消で5日に戻し、実働と他の職員から分離する', async ({ browser, page }) => {
  test.setTimeout(420_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const applicant = generateUser();
  const colleague = generateUser();
  const work = { name: applicant.name, day, start: day, end };
  const options = { baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' };
  const ownerContext = await browser.newContext(options);
  const otherContext = await browser.newContext(options);
  try {
    const admin = await ownerContext.newPage();
    const other = await otherContext.newPage();
    await test.step('通常の招待とシフト管理で8時間の予定を登録。付与前は本人の残数なし', async () => {
      await setupNewOrg(admin, owner);
      await inviteWorker(admin, page, applicant);
      await inviteColleague(admin, other, colleague);
      await addShift(admin, applicant, day, '17:00');
      await setupWorkRules(admin, work);
      await openMine(page, applicant.name, day);
      await expect(page.getByText('勤務予定 09:00〜17:00', { exact: true })).toBeVisible();
      await openWorkDisclosure(page, '休暇を申請・確認');
      await expect(empty(page)).toBeVisible();
      await expect(page.getByRole('button', { name: '休暇を申請', exact: true, includeHidden: true })).toHaveCount(0);
    });
    await test.step('1日480分で5日分を付与し、本人申請後も承認待ちの間は5日', async () => {
      await grant(admin, applicant);
      await page.reload();
      await openWorkDisclosure(page, '休暇を申請・確認');
      await expect(balance(page, 5)).toBeVisible();
      await select(page, page.getByRole('combobox', { name: '使用する休暇' }), '年次有給休暇');
      await select(page, page.getByRole('combobox', { name: '取得単位' }), '1日');
      await page.getByRole('button', { name: '休暇を申請', exact: true }).click();
      await expect(record(page, '承認待ち')).toBeVisible();
      await page.reload();
      await expect(record(page, '承認待ち')).toBeVisible();
      await openWorkDisclosure(page, '休暇を申請・確認');
      await expect(balance(page, 5)).toBeVisible();
      await expect(page.getByRole('button', { name: '申請を承認', exact: true, includeHidden: true })).toHaveCount(0);
    });
    await test.step('担当が承認し、本人・担当が実働0分と有給休暇8時間・残4日を再読', async () => {
      await openWork(admin, work);
      await openWorkDisclosure(admin, '休暇を申請・確認');
      await expect(balance(admin, 5)).toBeVisible();
      await record(admin, '承認待ち').getByRole('button', { name: '申請を承認' }).click();
      await openReadbackHistory(admin, '確認済み');
      for (const viewer of [admin, page]) {
        await viewer.reload();
        await openWorkDisclosure(viewer, '休暇を申請・確認');
        await openWorkDisclosure(viewer, '申請・打刻・訂正履歴');
        await expect(balance(viewer, 4)).toBeVisible();
        await expect(record(viewer, '確認済み')).toContainText('休暇 8時間');
        await expect(viewer.getByTestId('day-worked')).toHaveText('実働 0分');
      }
      await chooseWorkMode(admin, '期間締め');
      await openWorkDisclosure(admin, '時間外・深夜・休日・休暇の内訳');
      await expect(admin.getByText(/法定休日\s+0分\s+有給休暇\s+8時間/)).toBeVisible();
      await expect(page.getByRole('button', { name: '休暇を取り消す', exact: true, includeHidden: true })).toHaveCount(0);
    });
    await test.step('同じ事業所の別職員には申請者の予定・残数・履歴と担当操作を表示しない', async () => {
      await openMine(other, colleague.name, day);
      await openWorkDisclosure(other, '休暇を申請・確認');
      await expect(empty(other)).toBeVisible();
      await expect(other.getByText(/年次有給休暇|勤務予定 09:00〜17:00/)).toHaveCount(0);
      await expect(other.getByRole('group', { name: '休暇 確認済み', exact: true, includeHidden: true })).toHaveCount(0);
      await expect(other.getByRole('button', { name: /^(申請を承認|休暇を取り消す|休暇を申請)$/, includeHidden: true })).toHaveCount(0);
    });
    await test.step('担当の理由付き取消で元の5日へ復元し、申請・承認・取消の履歴を再読', async () => {
      await chooseWorkDay(admin, day);
      await openWorkDisclosure(admin, '申請・打刻・訂正履歴');
      const confirmed = record(admin, '確認済み');
      const reason = '合成試験　取得日を変更';
      await confirmed.getByRole('button', { name: '休暇を取り消す' }).click();
      await confirmed.getByLabel(/^取消理由/).fill(reason);
      await confirmed.getByRole('button', { name: '取消を確定' }).click();
      await openReadbackHistory(admin, '取消済み');
      await expect(record(admin, '取消済み')).toContainText(reason);
      for (const viewer of [admin, page]) {
        await viewer.reload();
        await openWorkDisclosure(viewer, '休暇を申請・確認');
        await openWorkDisclosure(viewer, '申請・打刻・訂正履歴');
        await expect(balance(viewer, 5)).toBeVisible();
        await expect(record(viewer, '承認待ち（旧版）')).toBeVisible();
        await expect(record(viewer, '確認済み（旧版）')).toBeVisible();
        await expect(record(viewer, '取消済み')).toContainText(reason);
        await expect(viewer.getByRole('button', { name: '勤務日 ' + day + ' 予定のみ', exact: true })).toBeVisible();
      }
    });
  } finally {
    await otherContext.close();
    await ownerContext.close();
  }
});
