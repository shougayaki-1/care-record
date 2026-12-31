import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { generateUser, registerStaff, setupNewOrg } from './helpers';
import { localAttendanceFixture } from './localAttendanceFixture';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_FORMAL_MODE_CONTROL_ENABLED !== 'true', '専用の運用設定試験のみ');
test.use({ timezoneId: 'Asia/Tokyo' });

const source = readFileSync('supabase/tests/attendance_v2_operational_resume.test.sql', 'utf8');
function block(name: string) {
  const start = source.indexOf('-- BEGIN ' + name);
  const end = source.indexOf('-- END ' + name, start);
  if (start < 0 || end <= start) throw new Error('Missing isolated setup');
  return source.slice(start, end);
}

async function settings(page: Page, mode: string, path = '/app/settings') {
  await page.goto(path);
  await page.getByRole('link', { name: '勤怠V2の利用設定' }).click();
  await expect(page.getByRole('heading', { name: '現在の状態 ' + mode, exact: true })).toBeVisible();
}

async function internalWork(page: Page, day: string, hour: number, staff: string) {
  const name = '運用設定試験の会議 ' + hour;
  await page.goto('/app/internal-work');
  await page.getByRole('button', { name: '内勤を記録', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '内勤を記録', exact: true });
  await dialog.getByRole('combobox', { name: /担当スタッフ/ }).click();
  await page.getByRole('option', { name: staff, exact: true }).click();
  await dialog.getByLabel('件名').fill(name);
  await dialog.getByLabel('開始日時').fill(day + 'T' + hour + ':00');
  await dialog.getByLabel('終了日時').fill(day + 'T' + (hour + 1) + ':00');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(name, { exact: true })).toHaveCount(1);
}

test('通常の事業所設定で一括開始・通常停止・緊急停止・再開し、内勤原本を維持する', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const reviewer = await browser.newPage({ timezoneId: 'Asia/Tokyo' });
  const owner = generateUser(), other = generateUser();
  try {
    await setupNewOrg(page, owner);
    await registerStaff(page, owner.name, owner.email);
    await setupNewOrg(reviewer, other);
    // Bootstrap is the existing #209 finish. The two browsers are distinct
    // attested reviewers and registrars. No fixture moves OFF to formal.
    const setup = block('isolated setup').replaceAll('fixture-208-', 'fixture-' + owner.orgName.slice(4) + '-');
    const day = localAttendanceFixture(owner.orgName, `
      ${block('isolated keys')}
      update operation_keys set id=:'office' where i=1;
      update operation_keys set id=:'operator' where i=18;
      update operation_keys set id=(select m.user_id from public.organization_members m
        join public.organizations o on o.id=m.organization_id where o.name=:'reviewer_org' and m.role='owner') where i=19;
      ${setup}
      update public.profiles set last_organization_id=:'office' where id=pg_temp.ov(19);
      select pg_temp.od();`, ['-v', 'reviewer_org=' + other.orgName]);
    if (!day || !/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error('Missing synthetic day');
    await settings(page, 'OFF');
    await internalWork(page, day, 10, owner.name);
    for (const [action, from, to, label] of [
      ['activate', 'OFF', '正式運用', '正式運用の開始'],
      ['stop', '正式運用', '通常停止', '通常停止'],
      ['emergency', '通常停止', '緊急停止', '緊急停止'],
      ['resume', '緊急停止', '正式運用', '正式運用の再開'],
    ] as const) {
      // Supply only the independently held source, as production custody would.
      const id = localAttendanceFixture(owner.orgName, block('decision intake') + `
        select pg_temp.intake(:'office',:'operation',:'day'::date);`, ['-v', 'operation=' + action, '-v', 'day=' + day]);
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      await settings(reviewer, from, '/app/profile');
      await reviewer.getByRole('link', { name: label + 'を確認' }).click();
      await expect(reviewer.getByText(day, { exact: true })).toBeVisible();
      await reviewer.getByLabel('現在のパスワード').fill(other.password);
      await reviewer.getByRole('button', { name: '本人確認して独立承認を記録' }).click();
      await expect(reviewer.getByText(/独立承認を記録しました/)).toBeVisible();
      await settings(page, from);
      await page.getByRole('link', { name: label + 'を反映' }).click();
      await expect(page.getByText(day, { exact: true })).toBeVisible();
      await page.getByLabel('現在のパスワード').fill(owner.password);
      await page.getByRole('button', { name: '本人確認して' + label + 'を反映' }).click();
      await expect(page.getByText(to + 'への切替を記録しました。')).toBeVisible();
      await page.getByRole('link', { name: '現在の利用設定を確認' }).click();
      await expect(page.getByRole('heading', { name: '現在の状態 ' + to, exact: true })).toBeVisible();
      await expect(page.getByText('利用開始日 ' + day)).toBeVisible();
      if (action === 'emergency') await internalWork(page, day, 11, owner.name);
    }
    await page.goto('/app/history');
    await expect(page.locator('[data-record-key^="internal:"]')).toHaveCount(2);
    expect(localAttendanceFixture(owner.orgName, `
      select count(*) from private.attendance_v2_formal_mode_applications a
        join private.attendance_v2_formal_mode_decisions d using(decision_id) where d.organization_id=:'office';`)).toBe('4');
  } finally {
    await reviewer.close();
  }
});
