import { expect, test, type Page } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { dateShift, todayJst } from '../src/features/attendance/work/format';
import { generateUser, setupNewOrg } from './helpers';
import { addShift, changeEnd, openMine, readShift } from './helpers/normal-shift';
import { inviteWorker } from './helpers/normal-sources';

test.use({ timezoneId: 'Asia/Tokyo' });

function cell(page: Page, day: string) {
  return page.locator('.fc-daygrid-day[data-date="' + day + '"]');
}

async function drag(page: Page, from: string, to: string) {
  // A reload can display events before the assignment data needed for edits.
  await expect(page.getByRole('button', { name: '単発シフトを追加' })).toBeEnabled();
  await expect(page.getByRole('button', { name: '表示中の形式でPDF出力' })).toBeEnabled();
  const event = cell(page, from).locator('.shift-calendar-event.fc-event-draggable');
  await expect(event).toHaveCount(1);
  await event.hover();
  const box = await cell(page, to).boundingBox();
  if (!box) throw new Error('The destination date must be visible.');
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 20 });
  await page.mouse.up();
}

test('カレンダーで古い予定の移動を拒否し、再読後は担当区間ごと翌日に移動する', async ({ browser, page }) => {
  test.setTimeout(300_000);
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(process.env.E2E_LOCAL_PROJECT).toMatch(/^care-record-e2e-[a-f0-9]{10}$/);
  expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  if ((page.viewportSize()?.width ?? 0) < 600) await page.setViewportSize({ width: 390, height: 844 });
  const owner = generateUser();
  const employee = generateUser();
  const context = await browser.newContext({ baseURL: e2eAppOrigin, viewport: page.viewportSize(), timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await context.newPage();
    await setupNewOrg(admin, owner);
    await inviteWorker(admin, page, employee);
    // Mid-month Tuesday and Wednesday share a row even on the mobile grid.
    const start = todayJst().slice(0, 7) + '-08';
    const day = dateShift(start, (9 - new Date(start).getUTCDay()) % 7);
    const next = dateShift(day, 1);
    await addShift(admin, employee, day, '10:00');
    await admin.goto('/app/shifts/manage?shiftTab=fullCalendar&calendarMonth=' + day.slice(0, 7));
    await expect(cell(admin, day).locator('.shift-calendar-event')).toHaveCount(1);
    const editor = await context.newPage();
    const initial = await readShift(editor, day, '10:00');
    await changeEnd(initial, day, '10:15');
    await expect(editor.getByText('シフト情報を保存しました', { exact: true })).toBeVisible();
    await drag(admin, day, next);
    await expect(admin.getByText('予定や担当が変更されています。最新のシフトで確認してください。')).toBeVisible();
    await expect(cell(admin, next).locator('.shift-calendar-event')).toHaveCount(0);
    await openMine(page, employee.name, day);
    await expect(page.getByText('勤務予定 09:00〜10:15', { exact: true })).toBeVisible();

    await admin.reload();
    await Promise.all([
      expect(admin.getByText('シフト時間を調整しました', { exact: true })).toBeVisible(),
      drag(admin, day, next),
    ]);
    await admin.reload();
    await expect(cell(admin, next).locator('.shift-calendar-event')).toHaveCount(1);
    await expect(cell(admin, day).locator('.shift-calendar-event')).toHaveCount(0);
    const moved = await readShift(admin, next, '10:15');
    const starts = moved.getByLabel(/^開始日時/);
    await expect(starts).toHaveCount(2);
    await expect(starts.first()).toHaveValue(next + 'T09:00');
    await expect(starts.last()).toHaveValue(next + 'T09:00');
    await page.reload();
    await expect(page.getByText('勤務予定 なし', { exact: true })).toBeVisible();
    await page.getByText('予定の履歴', { exact: true }).click();
    await expect(page.getByText('09:00〜10:15 → なし', { exact: true })).toBeVisible();
    await page.goto('/app/record');
    await openMine(page, employee.name, next);
    await expect(page.getByText('勤務予定 09:00〜10:15', { exact: true })).toBeVisible();
    await expect(page.getByTestId('day-worked')).toHaveCount(0);
  } finally {
    await context.close();
  }
});
