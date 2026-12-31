import { expect, test } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { roles, closeMonth } from './statementFlow';
import { fixture } from './ownPublication';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_SETUP_ENABLED !== 'true'
  || process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED !== 'true'
  || process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_CANDIDATE_ENABLED !== 'true'
  || process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_SOURCE_VERIFICATION_ENABLED !== 'true'
  || process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_VALUE_EVIDENCE_ENABLED !== 'true', '給与明細の専用試験のみ');

test('給与期間一覧から根拠と明細を開き、現在の正規担当者が確認して再読する', async ({ page, browser }) => {
  test.setTimeout(600_000);
  const worker = generateUser();
  const actors = roles.map(() => generateUser());
  const pages = [];
  const wait = { timeout: 60_000 };
  try {
    await setupNewOrg(page, worker);
    for (const actor of actors) {
      const actorPage = await browser.newPage();
      pages.push(actorPage);
      await setupNewOrg(actorPage, actor);
    }
    const { id, gross } = closeMonth(worker.orgName, actors);
    const [review] = pages;
    const list = '/app/attendance-v2/admin/ordinary-payroll-candidate';
    const expected = '控除前の総支給額 ' + gross.toLocaleString('ja-JP') + '円';
    await review.goto('/app/profile', wait);
    await review.getByRole('link', { name: '勤怠・給与', exact: true }).click(wait);
    await review.getByRole('link', { name: '支給額候補を開く' }).click(wait);
    await review.getByRole('link', { name: '給与期間と保留状況を確認' }).click(wait);
    await expect(review.getByRole('heading', { name: '給与期間と保留状況' })).toBeVisible(wait);
    await expect(review.getByRole('heading', { name: /^給与期間：\d{4}-\d{2}-\d{2} から/ })).toBeVisible(wait);
    await review.getByRole('link', { name: /候補と根拠を確認/ }).click(wait);
    await expect(review).toHaveURL(new RegExp(id + '\\?periods=1$'), wait);
    await review.getByRole('link', { name: '担当一覧へ戻る' }).click(wait);
    await review.getByRole('link', { name: /^給与明細 / }).click(wait);
    await expect(review).toHaveURL(new RegExp(id + '/statement\\?periods=1$'), wait);
    await expect(review.getByRole('heading', { name: expected, exact: true })).toBeVisible(wait);
    await review.getByRole('button', { name: '明細を作成' }).click();
    await expect(review.getByText(/明細を作成しました。/)).toBeVisible(wait);
    await review.getByRole('button', { name: '状況を読み直す' }).click(wait);
    await review.getByLabel('現在のパスワード').fill(actors[0].password, wait);
    await review.getByRole('button', { name: '算定根拠を確認', exact: true }).click(wait);
    await expect(review.getByText(/算定根拠を確認しました。/)).toBeVisible(wait);
    await review.getByRole('link', { name: '給与候補一覧に戻る' }).click(wait);
    expect(new URL(review.url()).pathname).toBe(list);
    await expect(review.getByText('現在の担当操作：算定根拠の確認（担当分完了）')).toBeVisible(wait);
    // Preparation and review remain distinct, no finalization or disclosure.
    expect(fixture(worker.orgName, `
      select count(*) filter (where e.stage='prepare'),count(*) filter(where e.stage='review'),
        count(*) filter (where e.stage in ('finalize','release','issue','retrieve'))
      from private.attendance_v2_statements d join private.attendance_v2_statement_events e using(statement_id)
      where d.organization_id=:'office';`)).toBe('1|1|0');
  } finally {
    await Promise.all(pages.map(p => p.close()));
  }
});
