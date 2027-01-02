import { expect, type Locator, type Page } from '@playwright/test';
import { dateShift } from '../../src/features/attendance/work/format';
import { clickMenu } from '../helpers';
import { client } from './normal-sources';
import { chooseWorkDay, openDateRange } from './normal-work';

const service = '合成 勤務予定';

export async function select(page: Page, field: Locator, name: string | RegExp) {
  await field.click();
  await page.getByRole('option', { name, exact: true }).click();
}

// Create the shift through the ordinary schedule UI. No attendance,
// initial balance, approval, payroll or role fixture is preloaded into the DB.
export async function addShift(admin: Page, employee: { name: string }, day: string, endTime: string) {
  await clickMenu(admin, '事業所設定');
  await admin.getByRole('tab', { name: '記録・統計' }).click();
  await admin.getByRole('heading', { name: 'サービス種別', exact: true }).locator('..')
    .getByRole('button', { name: '種別を追加', exact: true }).click();
  const add = admin.getByRole('dialog', { name: 'サービス種別を追加' });
  await add.getByLabel(/^種別名/).fill(service);
  await add.getByRole('button', { name: '追加', exact: true }).click();
  await expect(add).toBeHidden();
  await expect(admin.getByText(service, { exact: true }).filter({ visible: true })).toBeVisible();
  await clickMenu(admin, 'シフト管理');
  await admin.getByRole('button', { name: '単発シフトを追加' }).click();
  const shift = admin.getByRole('dialog', { name: '新規シフトの追加' });
  await select(admin, shift.getByRole('combobox', { name: /^利用者/ }), client);
  await shift.getByLabel(/^開始日時/).fill(day + 'T09:00');
  await shift.getByLabel(/^終了日時/).fill(day + 'T' + endTime);
  await select(admin, shift.getByRole('combobox', { name: /^サービス種別/ }), service);
  await shift.getByRole('button', { name: 'スタッフを追加', exact: true }).click();
  await select(admin, shift.getByRole('combobox', { name: /^スタッフ/ }), employee.name);
  await shift.getByRole('button', { name: '変更を保存', exact: true }).click();
  await expect(shift).toBeHidden();
  await expect(admin.getByText('シフト情報を保存しました', { exact: true })).toBeVisible();
}

export async function openMine(page: Page, name: string, day: string) {
  const end = dateShift(day, 1);
  await clickMenu(page, 'マイ勤怠');
  await expect(page.getByRole('link', { name: '自分の勤務', exact: true })).toHaveAttribute('aria-current', 'page');
  await openDateRange(page);
  await page.getByLabel('期間開始', { exact: true }).fill(day);
  await page.getByLabel('期間終了（当日を含む）', { exact: true }).fill(day);
  await page.getByRole('button', { name: 'この期間を表示' }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('start') === day && url.searchParams.get('end') === end);
  await chooseWorkDay(page, day);
  await expect(page.getByRole('heading', { level: 1 }).filter({ hasText: name })).toBeVisible();
  await expect(page.getByRole('link', { name: /勤怠管理|勤怠・給与設定/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '設定', exact: true })).toHaveCount(0);
}

export async function readShift(admin: Page, day: string, end: string) {
  // The next scheduled Monday can belong to a different month or year.
  await admin.goto('/app/shifts/manage?shiftTab=fullCalendar&calendarMonth=' + day.slice(0, 7));
  const entry = admin.locator('.fc-daygrid-day[data-date="' + day + '"] .shift-calendar-event');
  await expect(entry).toHaveCount(1);
  await entry.click();
  const dialog = admin.getByRole('dialog', { name: '単発シフトの編集・詳細' });
  await expect(dialog).toBeVisible();
  const ends = dialog.getByLabel(/^終了日時/);
  await expect(ends).toHaveCount(2);
  await expect(ends.first()).toHaveValue(day + 'T' + end);
  await expect(ends.last()).toHaveValue(day + 'T' + end);
  return dialog;
}

export async function changeEnd(dialog: Locator, day: string, end: string) {
  const ends = dialog.getByLabel(/^終了日時/);
  await ends.first().fill(day + 'T' + end);
  await ends.last().fill(day + 'T' + end);
  await dialog.getByRole('button', { name: '変更を保存', exact: true }).click();
}
