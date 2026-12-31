import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { clickMenu, generateUser, registerClient, registerStaff, setupNewOrg } from './helpers';

// Form inputs and received AI metadata refer to the same Japanese service date/time.
// Keep the browser timezone explicit so UTC CI runners use the same fixture instants.
test.use({ timezoneId: 'Asia/Tokyo' });

test('通常・内勤・AI承認の保存結果が重複なく本人の履歴へ反映される', async ({ page }) => {
  test.slow();
  const user = generateUser();
  await setupNewOrg(page, user);
  await registerStaff(page, user.name, user.email);
  await registerClient(page, 'Feed利用者');
  const today = await page.evaluate(() => {
    const date = new Date();
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  });

  await page.goto('/app/internal-work');
  await page.getByRole('button', { name: '内勤を記録', exact: true }).click();
  const internal = page.getByRole('dialog', { name: '内勤を記録', exact: true });
  await internal.getByLabel('件名').fill('Feed内勤会議');
  await internal.getByLabel('開始日時').fill(`${today}T10:00`);
  await internal.getByLabel('終了日時').fill(`${today}T11:00`);
  // Drop the first write before it reaches the disposable database. The form
  // must retain its input, leave loading, and permit one successful retry.
  let internalSaves = 0;
  let releaseInternal!: () => void;
  await page.route('**/app/internal-work', async (route) => {
    if (route.request().method() !== 'POST' || !route.request().postData()?.includes('Feed内勤会議')) return route.continue();
    internalSaves += 1;
    if (internalSaves === 1) return route.abort('failed');
    await new Promise<void>((resolve) => { releaseInternal = resolve; });
    await route.continue();
  });
  await internal.getByRole('button', { name: '保存', exact: true }).click();
  await expect(internal.getByRole('alert').filter({ hasText: '保存に失敗しました。入力内容は保持しています。もう一度保存してください。' })).toBeVisible();
  await expect(internal.getByLabel('件名')).toHaveValue('Feed内勤会議');
  await expect(internal.getByLabel('開始日時')).toHaveValue(`${today}T10:00`);
  await internal.getByRole('button', { name: '保存', exact: true }).click();
  await expect.poll(() => internalSaves).toBe(2);
  await expect(internal.getByRole('button', { name: /保存/ })).toHaveAttribute('aria-busy', 'true');
  await expect(internal.getByRole('button', { name: 'キャンセル', exact: true })).toBeDisabled();
  await internal.getByRole('button', { name: /保存/ }).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  expect(internalSaves).toBe(2);
  releaseInternal();
  await expect(internal).toBeHidden();
  await expect(page.getByText('Feed内勤会議', { exact: true })).toHaveCount(1);
  if (process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED === 'true') {
    const project = process.env.E2E_LOCAL_PROJECT ?? '';
    if (!/^care-record-e2e-[0-9a-f]{10}$/.test(project) || process.env.E2E_TEST_ENV !== 'true' ||
        process.env.APP_ENV !== 'test' || new URL(process.env.E2E_SUPABASE_TARGET_URL!).hostname !== '127.0.0.1' ||
        !/^Org [a-f0-9]{8}$/.test(user.orgName)) throw new Error('Disposable project required');
    // The only business record comes from the ordinary form above. Read the
    // minimal derived candidate twice, without creating a duty or an approval.
    const result = execFileSync('docker', ['exec', '-i', 'supabase_db_' + project, 'psql', '-XqAt', '-U', 'postgres',
      '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', 'org=' + user.orgName, '-v', 'day=' + today], {
      input: `select private.attendance_v2_internal_day(r.organization_id,r.staff_id,:'day',clock_timestamp())->'intervals'
        from public.internal_work_records r join public.organizations o on o.id=r.organization_id
        cross join generate_series(1,2) where o.name=:'org' and r.title='Feed内勤会議';`,
      encoding: 'utf8', timeout: 20000, stdio: ['pipe','pipe','pipe'],
    });
    const expected = [{ startSecond: 36000, endSecond: 39600, declaredSeconds: 3600 }];
    expect(result.trim().split('\n').map(value => JSON.parse(value))).toEqual([expected, expected]);
  }

  await clickMenu(page, '記録を作成');
  await page.getByText('Feed利用者 様', { exact: true }).click();
  await page.getByLabel('開始日時', { exact: true }).fill(`${today}T09:00`);
  await page.getByLabel('終了日時', { exact: true }).fill(`${today}T10:00`);
  await page.getByLabel('サービス提供').fill('1');
  await page.getByLabel('移動', { exact: true }).fill('0.5');
  await page.getByLabel('精算額').fill('0');
  let normalSaves = 0;
  await page.route('**/app/record/**', async (route) => {
    if (route.request().method() !== 'POST' || !route.request().postData()?.includes('"status":"pending"')) return route.continue();
    normalSaves += 1;
    if (normalSaves === 1) return route.abort('failed');
    await route.continue();
  });
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await page.getByRole('button', { name: '送信する', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '保存に失敗しました。入力内容は保持しています。もう一度操作してください。' }).first()).toBeVisible();
  await expect(page.getByLabel('開始日時', { exact: true })).toHaveValue(`${today}T09:00`);
  await expect(page.getByLabel('終了日時', { exact: true })).toHaveValue(`${today}T10:00`);
  await expect(page.getByLabel('サービス提供')).toHaveValue('1');
  await expect(page.getByLabel('移動', { exact: true })).toHaveValue('0.5');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await page.getByRole('button', { name: '送信する', exact: true }).click();
  await expect(page.getByText('記録を送信しました')).toBeVisible();
  expect(normalSaves).toBe(2);
  await page.goto('/app/history');
  await expect(page.locator('[data-record-key^="report:"]')).toHaveCount(1);
  await expect(page.locator('[data-record-key^="internal:"]')).toHaveCount(1);

  // Seed a received AI result only in the runner's disposable local database.
  // No external AI service or hosted credentials are used.
  expect(process.env.E2E_TEST_ENV).toBe('true');
  expect(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname).toBe('127.0.0.1');
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: organization, error: orgError } = await admin.from('organizations').select('id').eq('name', user.orgName).single();
  expect(orgError).toBeNull();
  const { data: staff, error: staffError } = await admin.from('staffs').select('id, user_id').eq('organization_id', organization!.id).eq('name', user.name).single();
  expect(staffError).toBeNull();
  const { data: candidate, error: insertError } = await admin.from('ai_import_candidates').insert({ organization_id: organization!.id, created_by: staff!.user_id, source_file_name: 'feed-test.pdf', payload: { meta: { date: today, start_at: '11:00', end_at: '12:00', client_name: 'Feed利用者', helper_names: [user.name], client_id_candidate: null, helper_id_candidates: [], travel_time_hours: 0.5 }, values: {}, confidence: 'high', warnings: [] } }).select('id').single();
  expect(insertError).toBeNull();
  const candidateCard = page.locator(`[data-record-key="ai_submission:${candidate!.id}"]`);
  await expect(candidateCard).toBeVisible({ timeout: 45000 });
  await expect(page.locator('[data-record-key]')).toHaveCount(3);
  await expect(page.locator('[data-record-key]').first()).toHaveAttribute('data-record-key', `ai_submission:${candidate!.id}`);

  await page.goto('/app/ai-candidates');
  await page.getByRole('button', { name: '内容を確認・修正', exact: true }).first().click();
  const review = page.getByRole('dialog', { name: '提供記録の確認・修正' });
  await review.getByRole('combobox', { name: '交通手段' }).click();
  await page.getByRole('option', { name: '交通費なし', exact: true }).click();
  let approvals = 0;
  await page.route('**/app/ai-candidates', async (route) => {
    if (route.request().method() !== 'POST' || !route.request().postData()?.includes(candidate!.id)) return route.continue();
    approvals += 1;
    if (approvals === 1) return route.abort('failed');
    await route.continue();
  });
  await review.getByRole('button', { name: '内容を確認して承認', exact: true }).click();
  await expect(review.getByRole('alert').filter({
    hasText: '承認結果を確認できませんでした。入力内容は保持しています。再承認の前に、提供記録一覧で承認済みか確認してください。',
  })).toBeVisible();
  await expect(review).toBeVisible();
  await expect(review.getByRole('combobox', { name: '交通手段' })).toHaveText('交通費なし');
  // The browser cannot infer whether an interrupted approval committed. In
  // this fixture we deliberately aborted before delivery. Verify that before retrying.
  const beforeRetry = await admin.from('ai_import_provenance').select('report_id').eq('candidate_id', candidate!.id);
  expect(beforeRetry.error).toBeNull();
  expect(beforeRetry.data).toEqual([]);
  expect(approvals).toBe(1);
  await review.getByRole('button', { name: '内容を確認して承認', exact: true }).click();
  await expect(review).toBeHidden();
  expect(approvals).toBe(2);
  await expect(page.getByText('AI送信を確認し、提供記録を承認しました')).toBeVisible();

  await page.goto('/app/history');
  await expect(page.locator('[data-record-key^="report:"]')).toHaveCount(2);
  await expect(page.locator('[data-record-key^="internal:"]')).toHaveCount(1);
  await expect(page.locator('[data-record-key^="ai_submission:"]')).toHaveCount(0);
  const { data: provenance } = await admin.from('ai_import_provenance').select('report_id').eq('candidate_id', candidate!.id).single();
  const { data: savedReport, error: reportError } = await admin.from('reports').select('start_at').eq('id', provenance!.report_id).single();
  expect(reportError).toBeNull();
  expect(Date.parse(savedReport!.start_at!)).toBe(Date.parse(`${today}T11:00:00+09:00`));
  const approved = page.locator(`[data-record-key="report:${provenance!.report_id}"]`);
  await expect(approved.getByText('承認済', { exact: true })).toBeVisible();
  await expect(page.locator('[data-record-key]').first()).toHaveAttribute('data-record-key', `report:${provenance!.report_id}`);
  await page.getByLabel('日付絞り込み').fill('2000-01-01');
  await expect(page.locator('[data-record-key]')).toHaveCount(0);
  await page.getByLabel('日付絞り込み').fill('');
  await expect(page.locator('[data-record-key]')).toHaveCount(3);
  await approved.getByRole('button').click();
  await expect(page).toHaveURL(new RegExp(`reportId=${provenance!.report_id}`));
});
