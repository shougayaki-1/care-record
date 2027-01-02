import { expect, test, type Page } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { dateShift, todayJst } from '../src/features/attendance/work/format';
import { clickMenu, generateUser, setupNewOrg } from './helpers';
import { addShift, changeEnd, openMine, readShift, select } from './helpers/normal-shift';
import { client, inviteWorker } from './helpers/normal-sources';
import { openDateRange, chooseWorkDay, openWork, setupWorkRules } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

const hold = '上限超過を増やすシフトの確定を保留する';
const denial = '勤務上限を超えるため、このシフトを保存できません。時間や担当を見直してください。';
const warning = '勤務予定を含めると、時間外または休日勤務の上限を超える見込みです。';
const limits = '勤務上限・勤務間の休息（任意）';

async function configureLimit(admin: Page, name: string, day: string) {
  await setupWorkRules(admin, { name, day, start: day, end: dateShift(day, 1) });
  await admin.getByRole('tab', { name: '休日・休暇・上限', exact: true }).click();
  await select(admin, admin.getByRole('combobox', { name: /^休日を指定する職員/ }), new RegExp(name));
  await admin.getByLabel(/^休日指定日/).fill(day);
  await select(admin, admin.getByRole('combobox', { name: /^休日区分/ }), '法定休日以外');
  await admin.getByLabel(/^指定理由/).fill('合成試験　通常の勤務日');
  await admin.getByRole('button', { name: '休日指定を保存' }).click();
  await expect(admin.getByText(new RegExp(name + '.*' + day + '.*法定休日以外'))).toBeVisible();
  await admin.getByText(limits, { exact: true }).click();
  await select(admin, admin.getByRole('combobox', { name: /^上限を設定する職員/ }), new RegExp(name));
  await admin.getByLabel(/^確認の開始日/).fill(day);
  await admin.getByLabel(/^確認の終了日/).fill(day);
  await admin.getByLabel('時間外の上限（分）', { exact: true }).fill('60');
  const prevent = admin.getByRole('switch', { name: hold });
  await expect(prevent).not.toBeChecked();
  await prevent.check();
  await admin.getByRole('button', { name: '勤務上限を保存' }).click();
  const saved = admin.getByText(/時間外上限\s+1時間.*上限超過を増やすシフトは保留/);
  await expect(saved).toBeVisible();
  await admin.reload();
  await admin.getByText(limits, { exact: true }).click();
  await expect(saved).toBeVisible();
  await admin.getByRole('button', { name: 'この設定を呼び出す' }).click();
  await expect(prevent).toBeChecked();
}

async function checkPlan(page: Page, end: string, hours: string) {
  await page.reload();
  await expect(page.getByText('勤務予定 09:00〜' + end, { exact: true })).toBeVisible();
  await expect(page.getByText(warning, { exact: true })).toBeVisible();
  await expect(page.getByText('上限超過を増やすシフトの確定は保留します。')).toBeVisible();
  await expect(page.getByText(new RegExp('未消化の予定 ' + hours + '.*時間外の上限 1時間'))).toBeVisible();
}

test('上限を超える予定の短縮と取消は保存でき、超過を増やす再延長だけを保留する', async ({ browser, page }) => {
  test.setTimeout(360_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const employee = generateUser();
  const today = todayJst();
  const day = dateShift(today, 7 - (new Date(today).getUTCDay() + 6) % 7);
  const context = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await context.newPage();
    await test.step('通常のシフト管理で翌週月曜の10時間を保存し、職員1人・1日限定の時間外上限を設定', async () => {
      await setupNewOrg(admin, owner);
      await inviteWorker(admin, page, employee);
      await addShift(admin, employee, day, '19:00');
      await configureLimit(admin, employee.name, day);
      await openMine(page, employee.name, day);
      await checkPlan(page, '19:00', '10時間');
      await expect(page.getByRole('link', { name: 'シフト管理', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '勤務上限を保存' })).toHaveCount(0);
    });
    await test.step('時間外が2時間から1時間30分に減る短縮を保存し、本人が再読', async () => {
      const dialog = await readShift(admin, day, '19:00');
      await changeEnd(dialog, day, '18:30');
      await expect(dialog).toBeHidden();
      await expect(admin.getByText('シフト情報を保存しました', { exact: true })).toBeVisible();
      await checkPlan(page, '18:30', '9時間30分');
    });
    await test.step('上限をさらに超える変更は拒否され、シフト本体と担当区間はともに9時間30分のまま', async () => {
      const dialog = await readShift(admin, day, '18:30');
      await changeEnd(dialog, day, '19:00');
      await expect(admin.getByText(denial, { exact: true })).toBeVisible();
      await expect(dialog).toBeVisible();
      await checkPlan(page, '18:30', '9時間30分');
    });
    await test.step('元の予定をお休みに変更し、担当は取消理由、本人は予定からの除外を再読', async () => {
      const dialog = await readShift(admin, day, '18:30');
      const reason = '合成試験　勤務予定の取消';
      await dialog.getByPlaceholder(/理由を入力/).fill(reason);
      await dialog.getByRole('button', { name: 'お休みにする', exact: true }).click();
      await admin.getByRole('dialog', { name: '確認', exact: true }).getByRole('button', { name: 'OK' }).click();
      await expect(admin.getByText('シフトをお休みに設定しました', { exact: true })).toBeVisible();
      const cancelled = await readShift(admin, day, '18:30');
      await expect(cancelled).toContainText('キャンセル理由: ' + reason);
      await page.reload();
      await expect(page.getByText(/未消化の予定 0分/)).toBeVisible();
      await expect(page.getByText(warning, { exact: true })).toHaveCount(0);
      await expect(page.getByText('勤務予定 なし', { exact: true })).toBeVisible();
      await expect(page.getByText('取消済みの予定 09:00〜18:30', { exact: true })).toBeVisible();
    });
  } finally {
    await context.close();
  }
});

async function readGeneratedDays(reader: Page, held: string, accepted: string) {
  await chooseWorkDay(reader, held);
  const upcoming = reader.getByText('これからの勤務日です。勤務の有無を今確定する必要はありません。', { exact: true });
  const nonwork = reader.getByRole('button', { name: 'この日を非勤務にする', exact: true, includeHidden: true });
  await expect(upcoming).toBeVisible();
  await expect(reader.getByRole('button', { name: '勤務日 ' + held + ' 予定なし', exact: true })).toBeVisible();
  await expect(nonwork).toHaveCount(0);
  await expect(reader.getByRole('group', { name: '勤務予定', exact: true })).toHaveCount(0);
  await expect(reader.getByTestId('day-worked')).toHaveCount(0);
  await chooseWorkDay(reader, accepted);
  await reader.reload();
  await chooseWorkDay(reader, accepted);
  const plans = reader.getByRole('group', { name: '勤務予定', exact: true });
  await expect(plans.getByText('勤務予定 09:00〜19:00', { exact: true })).toBeVisible();
  await expect(upcoming).toBeVisible();
  await expect(reader.getByRole('button', { name: '勤務日 ' + accepted + ' 予定あり', exact: true })).toBeVisible();
  await expect(nonwork).toHaveCount(0);
  await expect(reader.getByTestId('day-worked')).toHaveCount(0);
}

test('ひな形の一括生成で上限を超える日だけを保留し、別日の予定を本人と担当が再読する', async ({ browser, page }) => {
  test.setTimeout(360_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const employee = generateUser();
  // Generate a full future month, beyond the pattern's first effective date.
  const month = dateShift(todayJst().slice(0, 7) + '-01', 32).slice(0, 7);
  const first = month + '-01';
  const held = dateShift(first, (8 - new Date(first).getUTCDay()) % 7);
  const accepted = dateShift(held, 7);
  const context = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await context.newPage();
    await test.step('翌月の第1月曜だけ時間外1時間の上限を保存し、毎週月曜10時間のひな形を登録', async () => {
      await setupNewOrg(admin, owner);
      await inviteWorker(admin, page, employee);
      await configureLimit(admin, employee.name, held);
      await clickMenu(admin, 'シフト管理');
      await admin.getByRole('tab', { name: '基本パターン(ひな形)' }).click();
      await admin.getByRole('button', { name: 'ひな形を追加', exact: true }).click();
      const dialog = admin.getByRole('dialog', { name: '基本パターン（ひな形）の登録' });
      await select(admin, dialog.getByRole('combobox', { name: /^利用者/ }), client);
      await dialog.getByLabel(/^開始時間/).fill('09:00');
      await dialog.getByLabel(/^終了時間/).fill('19:00');
      await dialog.getByRole('button', { name: '区間を追加', exact: true }).click();
      await expect(dialog.getByLabel(/^区間開始/)).toHaveValue('09:00');
      await expect(dialog.getByLabel(/^区間終了/)).toHaveValue('19:00');
      await dialog.getByRole('button', { name: 'スタッフを追加', exact: true }).click();
      const staff = dialog.locator('label').filter({ hasText: /^スタッフ$/ }).locator('..').getByRole('combobox');
      await select(admin, staff, employee.name);
      await dialog.getByRole('checkbox', { name: '月', exact: true }).check();
      await dialog.getByRole('button', { name: 'ひな形を登録', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(admin.getByText('新規ひな形を登録しました', { exact: true })).toBeVisible();
    });

    await test.step('月のプレビューから一括生成し、保留された1日と理由を再確認', async () => {
      const monthActions = admin.getByRole('region', { name: 'ひな形の月次操作' });
      await monthActions.getByLabel('対象月', { exact: true }).fill(month);
      await monthActions.getByRole('button', { name: '展開プレビュー' }).click();
      const preview = admin.getByRole('dialog', { name: /展開の確認/ });
      await expect(preview.getByText(/展開予定の総シフト数：\s*[45]\s*件/)).toBeVisible();
      await preview.getByRole('button', { name: '確定してカレンダーに展開' }).click();
      const failures = admin.getByRole('alert').filter({ hasText: /一括生成で保存できなかったシフト\s*1件/ });
      await expect(failures.getByText(denial, { exact: true })).toBeVisible();
      await expect(failures.getByText(held, { exact: true })).toBeVisible();
      await admin.getByRole('tab', { name: '基本パターン(ひな形)' }).click();
      await expect(failures.getByText(held, { exact: true })).toBeVisible();
      await admin.goto('/app/shifts/manage?shiftTab=fullCalendar&calendarMonth=' + month);
      const entries = (date: string) => admin.locator('.fc-daygrid-day[data-date="' + date + '"] .shift-calendar-event');
      await expect(entries(accepted)).toHaveCount(1);
      await expect(entries(held)).toHaveCount(0);
    });

    await test.step('担当者と職員本人が保留日と登録日の予定を再読し、実働が生じないことを確認', async () => {
      await openWork(admin, { name: employee.name, start: held, end: dateShift(accepted, 1), day: held });
      await readGeneratedDays(admin, held, accepted);
      await openMine(page, employee.name, held);
      await openDateRange(page);
      await page.getByLabel('期間終了（当日を含む）', { exact: true }).fill(accepted);
      await page.getByRole('button', { name: 'この期間を表示' }).click();
      await expect(page).toHaveURL(url => url.searchParams.get('end') === dateShift(accepted, 1));
      await readGeneratedDays(page, held, accepted);
    });
  } finally {
    await context.close();
  }
});
