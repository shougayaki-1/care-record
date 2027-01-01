import { expect, test, type Page } from '@playwright/test';
import { e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import { dateShift, todayJst } from '../src/features/attendance/work/format';
import { generateUser, setupNewOrg } from './helpers';
import { addShift, changeEnd, openMine, readShift } from './helpers/normal-shift';
import { client, inviteWorker } from './helpers/normal-sources';
import { openWork } from './helpers/normal-work';

test.use({ timezoneId: 'Asia/Tokyo' });

const reason = '合成のみ　予定側に限る取消理由';
const schedule = (page: Page) => page.getByRole('group', { name: '勤務予定', exact: true });

async function readHistory(page: Page, cancelled: boolean) {
  await page.reload();
  const group = schedule(page);
  await expect(group.getByText(cancelled ? '勤務予定 なし' : '勤務予定 09:00〜10:15', { exact: true })).toBeVisible();
  await expect(page.getByTestId('day-worked')).toHaveCount(0);
  await group.getByText('予定の履歴', { exact: true }).click();
  await expect(group.getByText(/^当日変更/)).toBeVisible();
  await expect(group.getByText('09:00〜10:00 → 09:00〜10:15', { exact: true })).toBeVisible();
  if (cancelled) {
    await expect(group.getByText('取消済みの予定 09:00〜10:15', { exact: true })).toBeVisible();
    await expect(group.getByText(/^当日取消/)).toBeVisible();
    await expect(group.getByText('09:00〜10:15 → なし', { exact: true })).toBeVisible();
  } else {
    await expect(group.getByText(/^当日取消/)).toHaveCount(0);
  }
  await expect(group).not.toContainText(client);
  await expect(group).not.toContainText(reason);
}

test('本日のシフト変更と取消を本人・勤怠担当が再読し、予定だけでは実働にならない', async ({ browser, page }) => {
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
    const day = todayJst();
    await addShift(admin, employee, day, '10:00');
    await openMine(page, employee.name, day);
    await expect(schedule(page).getByText('勤務予定 09:00〜10:00', { exact: true })).toBeVisible();

    const initial = await readShift(admin, day, '10:00');
    await changeEnd(initial, day, '10:15');
    await expect(admin.getByText('シフト情報を保存しました', { exact: true })).toBeVisible();
    await expect(initial).toBeHidden();
    await readHistory(page, false);

    const changed = await readShift(admin, day, '10:15');
    await changed.getByPlaceholder(/当日体調不良/).fill(reason);
    await changed.getByRole('button', { name: 'お休みにする', exact: true }).click();
    await admin.getByRole('dialog', { name: '確認', exact: true }).getByRole('button', { name: 'OK' }).click();
    await expect(admin.getByText('シフトをお休みに設定しました', { exact: true })).toBeVisible();
    await readHistory(page, true);
    await openWork(admin, { name: employee.name, start: day, end: dateShift(day, 1), day });
    await readHistory(admin, true);
  } finally {
    await context.close();
  }
});
