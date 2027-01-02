import { openFullReportOriginal } from './helpers/report-original';
import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { e2eApiPath, e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import type { Database } from '../src/types/database.generated';
import { asNullableRpcArg } from '../src/types/json';
import { clickMenu, generateUser, registerClient, registerStaff, setupNewOrg } from './helpers';

test.use({ timezoneId: 'Asia/Tokyo' });

async function ordinaryApi(page: Page, expectedEmail: string) {
  const endpoint = `${e2eAppOrigin}${e2eApiPath}`;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (process.env.E2E_TEST_ENV !== 'true' || process.env.APP_ENV !== 'test'
    || process.env.NEXT_PUBLIC_SUPABASE_URL !== endpoint || !anonKey) {
    throw new Error('This test requires the runner-controlled loopback Supabase endpoint.');
  }

  // Reuse this test's already signed-in local session with the standard SSR
  // adapter. Do not create an admin session, change session state, or log cookies.
  const api = createServerClient<Database>(endpoint, anonKey, {
    cookies: {
      getAll: async () => page.context().cookies(e2eAppOrigin),
      setAll: () => { throw new Error('This comparison must not change the browser session.'); },
    },
    global: {
      fetch: (input, init) => {
        const target = new URL(input instanceof Request ? input.url : input);
        if (target.origin !== e2eAppOrigin || !target.pathname.startsWith(`${e2eApiPath}/`)
          || target.username || target.password) {
          throw new Error('A request outside the disposable Supabase rewrite was blocked.');
        }
        return fetch(input, { ...init, redirect: 'error' });
      },
    },
  });

  const identity = await api.auth.getUser();
  expect(Boolean(identity.error), 'owner must still have a genuine session').toBe(false);
  expect(identity.data.user?.email).toBe(expectedEmail);
  const actorId = identity.data.user?.id;
  if (!actorId) throw new Error('The fixture must have a stable authenticated identity.');
  return { api, actorId };
}

type FixtureApi = Awaited<ReturnType<typeof ordinaryApi>>['api'];

async function fixtureClient(api: FixtureApi, clientName: string) {
  const client = await api.from('clients').select('id, organization_id').eq('name', clientName).single();
  expect(client.error?.code ?? null, 'read the fixture client through normal REST').toBeNull();
  const orgId = client.data?.organization_id;
  const clientId = client.data?.id;
  if (!orgId || !clientId) throw new Error('The visible fixture client must identify its organization.');

  return { orgId, clientId };
}

async function localDate(page: Page) {
  return await page.evaluate(() => {
    const date = new Date();
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  });
}

test('同じ合成記録の送信・承認を画面と認証済みREST/RPCで照合できる', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  const clientName = '経路照合用の合成利用者';
  await setupNewOrg(page, owner);
  await registerStaff(page, owner.name, owner.email);
  await registerClient(page, clientName);
  await clickMenu(page, '記録を作成');
  await page.getByText(`${clientName} 様`, { exact: true }).click();
  await expect(page.getByRole('heading', { name: `${clientName} 様` })).toBeVisible();
  const date = await localDate(page);
  await page.getByLabel('開始日時', { exact: true }).fill(`${date}T08:00`);
  await page.getByLabel('終了日時', { exact: true }).fill(`${date}T09:00`);
  await page.getByLabel('サービス提供').fill('1');
  await page.getByLabel('精算額').fill('0');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await page.getByRole('button', { name: '送信する', exact: true }).click();
  await expect(page.getByText('記録を送信しました')).toBeVisible({ timeout: 20_000 });
  // The toast precedes the return navigation, which closes the mobile drawer.
  await expect(page).toHaveURL(/\/app\/record$/, { timeout: 20_000 });

  const { api } = await ordinaryApi(page, owner.email);
  const { orgId, clientId } = await fixtureClient(api, clientName);
  const reports = await api.from('reports').select('id, status').eq('client_id', clientId).single();
  expect(reports.error?.code ?? null, 'read the exact Action-created report through normal REST').toBeNull();
  expect(reports.data?.status).toBe('pending');
  const reportId = reports.data?.id;
  if (!reportId) throw new Error('The submitted synthetic report must have a stable identifier.');

  const approval = await api.rpc('transition_reports_authorized', {
    p_organization_id: orgId, p_report_ids: [reportId], p_transition: 'approve',
  });
  expect(approval.error?.code ?? null, 'use the supported approval RPC as the same authenticated owner').toBeNull();
  const approved = await api.from('reports').select('id, status').eq('id', reportId).single();
  expect(approved.error?.code ?? null, 'read the approved state through authenticated REST').toBeNull();
  expect(approved.data).toEqual({ id: reportId, status: 'approved' });

  await clickMenu(page, '未承認・差戻し');
  const pendingOnly = page.getByRole('combobox', { name: /^状態 / });
  await expect(pendingOnly).toHaveText('未承認・差戻し');
  await pendingOnly.click();
  await page.getByRole('option', { name: '承認済み', exact: true }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('status') === 'all' && url.searchParams.get('recordStatus') === 'approved');
  await expect(page.getByText('検索結果: 1 件', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(clientName, { exact: true }).filter({ visible: true }).first()).toBeVisible();
});

test('実績一覧の2ページ目に進み、1ページ目に戻っても記録の表示順が変わらない', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  const clientName = `一覧ページ送り用の合成利用者 ${owner.name}`;
  await setupNewOrg(page, owner);
  await registerStaff(page, owner.name, owner.email);
  await registerClient(page, clientName);
  const { api, actorId } = await ordinaryApi(page, owner.email);
  const { orgId, clientId } = await fixtureClient(api, clientName);
  const staff = await api.from('staffs').select('id').eq('organization_id', orgId).eq('user_id', actorId).single();
  expect(staff.error?.code ?? null).toBeNull();
  const staffId = staff.data?.id;
  if (!staffId) throw new Error('The pagination fixture requires the owner’s linked staff record.');

  // The two oldest reports share a start time across the page boundary.
  // Their distinct end times identify them in both list layouts.
  const reports: { id: string; start: string; endLabel: string }[] = [];
  for (let index = 0; index < 51; index++) {
    const date = new Date(Date.UTC(2026, 0, Math.max(1, index))).toISOString().slice(0, 10);
    const start = `${date}T09:00:00+09:00`;
    const endTime = index === 0 ? '10:30' : '10:00';
    const saved = await api.rpc('save_report_versioned', {
      p_organization_id: orgId, p_client_id: clientId,
      p_report_id: asNullableRpcArg<string>(null),
      p_shift_id: asNullableRpcArg<string>(null),
      p_segment_id: asNullableRpcArg<string>(null),
      p_start_at: start, p_end_at: `${date}T${endTime}:00+09:00`, p_status: 'pending',
      p_expected_version: 0, p_idempotency_key: randomUUID(),
      p_actual_staffs: [{ staff_id: staffId }],
      p_values: {
        _helpers: [owner.name], service_time: index === 0 ? '1.5' : '1', travel_time: '0', travel_cost_yen: 0,
        travel_expenses: [{ staff_id: staffId, staff_name: owner.name, method: 'none', amount_yen: 0 }],
      },
    });
    expect(saved.error?.code ?? null, `create synthetic report ${index + 1}`).toBeNull();
    const receipt = saved.data;
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || typeof receipt.recordId !== 'string') {
      throw new Error('The report save RPC must return the ID of the synthetic report.');
    }
    reports.push({ id: receipt.recordId, start, endLabel: `${date.replaceAll('-', '/')} ${endTime}` });
  }
  expect(new Set(reports.map(({ id }) => id)).size).toBe(51);
  const compareAscii = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const orderedEnds = reports.sort((a, b) => compareAscii(b.start, a.start) || compareAscii(a.id, b.id))
    .map(({ endLabel }) => endLabel);

  // Assert the real browser issues a bounded PostgREST query, not just a
  // visually paged list produced from a larger fetch.
  const waitForServerPage = (offset: number) => page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.origin === e2eAppOrigin && url.pathname === `${e2eApiPath}/rest/v1/reports`
      && response.request().method() === 'GET'
      && url.searchParams.get('clients.organization_id') === `eq.${orgId}`
      && url.searchParams.get('limit') === '50'
      && url.searchParams.get('offset') === String(offset)
      && url.searchParams.get('order') === 'start_at.desc,id.asc';
  });
  const firstResponse = waitForServerPage(0);
  await page.goto('/app/reports?clientId=all&recordStatus=all&from=&to=&status=all&order=desc&orderBy=start_at');
  expect((await firstResponse).ok()).toBe(true);
  const endTimes = page.getByText(/^2026\/\d{2}\/\d{2} 10:(00|30)$/).filter({ visible: true });
  const details = page.getByRole('button', { name: /の原本を確認$/ });
  const previous = page.getByRole('button', { name: '前へ', exact: true });
  const next = page.getByRole('button', { name: '次へ', exact: true });
  const assertPage = async (number: number, expected: string[]) => {
    await expect(page.getByText('検索結果: 51 件', { exact: true })).toBeVisible();
    await expect(page.getByText(`${number} / 2 ページ`, { exact: true })).toBeVisible();
    await expect(details).toHaveCount(expected.length);
    await expect(endTimes).toHaveText(expected);
  };

  const firstPage = orderedEnds.slice(0, 50);
  await assertPage(1, firstPage);
  await expect(previous).toBeDisabled();
  const nextResponse = waitForServerPage(50);
  await next.click();
  expect((await nextResponse).ok()).toBe(true);
  await assertPage(2, orderedEnds.slice(50));
  await expect(next).toBeDisabled();
  const previousResponse = waitForServerPage(0);
  await previous.click();
  expect((await previousResponse).ok()).toBe(true);
  await assertPage(1, firstPage);
});

test('個別承認と承認取消の後、3ページ目へ復帰し、末尾消失時だけ前ページへ移る', async ({ page, isMobile }) => {
  // One independent tenant in each existing Desktop Chrome / Pixel 7 project.
  // Use the normal authenticated save RPC for the minimum 102 rows needed to
  // exercise removal on page 3, then clamp after removing its final row.
  test.slow();
  const owner = generateUser();
  const clientName = `個別承認復帰の合成利用者 ${owner.name}`;
  await setupNewOrg(page, owner);
  await registerStaff(page, owner.name, owner.email);
  await registerClient(page, clientName);
  const { api, actorId } = await ordinaryApi(page, owner.email);
  const { orgId, clientId } = await fixtureClient(api, clientName);
  const staff = await api.from('staffs').select('id').eq('organization_id', orgId).eq('user_id', actorId).single();
  expect(staff.error?.code ?? null).toBeNull();
  const staffId = staff.data?.id;
  if (!staffId) throw new Error('The synthetic owner must have its own linked staff record.');

  const reports: { id: string; endLabel: string }[] = [];
  const fixtureStarted = performance.now();
  for (let index = 0; index < 102; index++) {
    // Distinct dates, all historical, deterministic descending order.
    const date = new Date(Date.UTC(2026, 7, index + 1)).toISOString().slice(0, 10);
    const saved = await api.rpc('save_report_versioned', {
      p_organization_id: orgId, p_client_id: clientId,
      p_report_id: asNullableRpcArg<string>(null),
      p_shift_id: asNullableRpcArg<string>(null),
      p_segment_id: asNullableRpcArg<string>(null),
      p_start_at: `${date}T09:00:00+09:00`, p_end_at: `${date}T10:00:00+09:00`, p_status: 'pending',
      p_expected_version: 0, p_idempotency_key: randomUUID(),
      p_actual_staffs: [{ staff_id: staffId }],
      p_values: {
        _helpers: [owner.name], service_time: '1', travel_time: '0', travel_cost_yen: 0,
        travel_expenses: [{ staff_id: staffId, staff_name: owner.name, method: 'none', amount_yen: 0 }],
      },
    });
    expect(saved.error?.code ?? null, `create synthetic report ${index + 1}`).toBeNull();
    const receipt = saved.data;
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || typeof receipt.recordId !== 'string') {
      throw new Error('The authenticated fixture save must return its report identifier.');
    }
    reports.push({ id: receipt.recordId, endLabel: `${date.replaceAll('-', '/')} 10:00` });
  }
  expect(new Set(reports.map(({ id }) => id)).size).toBe(102);
  reports.reverse();
  test.info().annotations.push({ type: 'fixture-duration', description: `102 authenticated saves: ${Math.round(performance.now() - fixtureStarted)}ms` });
  const [first, last] = reports.slice(100);
  const details = page.getByRole('button', { name: /の原本を確認$/ }).filter({ visible: true });
  const next = page.getByRole('button', { name: '次へ', exact: true });
  const statusFilter = page.getByRole('combobox', { name: /^状態 / });
  const from = '2026-08-01', to = '2026-11-30';
  const params = new URLSearchParams({ clientId, recordStatus: 'pending', from, to, status: 'all', order: 'desc', orderBy: 'start_at' });

  const assertFilters = async (status: 'all' | 'pending') => {
    await expect(page).toHaveURL(url => url.pathname === '/app/reports'
      && url.searchParams.get('clientId') === clientId
      && url.searchParams.get('recordStatus') === status
      && url.searchParams.get('from') === from && url.searchParams.get('to') === to
      && url.searchParams.get('status') === 'all'
      && url.searchParams.get('order') === 'desc' && url.searchParams.get('orderBy') === 'start_at'
      && !url.searchParams.has('reportReturn') && !url.searchParams.has('reportId'));
    await expect(page.getByRole('combobox', { name: /^利用者 / })).toHaveText(clientName);
    await expect(statusFilter).toHaveText(status === 'pending' ? '承認待ち' : '全て');
    await expect(page.getByLabel('開始日', { exact: true })).toHaveValue(from);
    await expect(page.getByLabel('終了日', { exact: true })).toHaveValue(to);
  };
  const assertPage = async (number: number, pages: number, total: number, rows: typeof reports) => {
    await expect(page.getByText(`検索結果: ${total} 件`, { exact: true })).toBeVisible();
    await expect(page.getByText(`${number} / ${pages} ページ`, { exact: true })).toBeVisible();
    await expect(details).toHaveCount(rows.length);
    await expect(page.getByText(/^2026\/\d{2}\/\d{2} 10:00$/).filter({ visible: true }))
      .toHaveText(rows.map(row => row.endLabel));
    // Verify the two actual responsive markup branches instead of claiming
    // a desktop/mobile pass merely because the browser project has a name.
    await expect(page.getByRole('table')).toHaveCount(isMobile ? 0 : 1);
    await expect(page.getByRole('checkbox', { name: `${clientName}の記録を選択`, exact: true })).toHaveCount(rows.length);
    await expect(page.getByRole('checkbox', { name: `${clientName}の記録を選択`, exact: true, checked: true })).toHaveCount(0);
  };
  const toThirdPage = async () => {
    await next.click();
    await expect(page.getByText('2 / 3 ページ', { exact: true })).toBeVisible();
    await next.click();
    await expect(page.getByText('3 / 3 ページ', { exact: true })).toBeVisible();
    await expect(next).toBeDisabled();
  };
  const transition = async (index: number, reportId: string, operation: 'approve' | 'remand') => {
    await openFullReportOriginal(page, details.nth(index));
    await expect(page).toHaveURL(url => url.pathname === `/app/record/${clientId}` && url.searchParams.get('reportId') === reportId);
    const approve = operation === 'approve';
    const action = page.getByRole('button', { name: approve ? '承認' : '承認取消', exact: true });
    await expect(action).toBeEnabled();
    await action.click();
    await page.getByRole('dialog', { name: approve ? '承認の確認' : '承認取消の確認' })
      .getByRole('button', { name: approve ? '承認する' : '差し戻す', exact: true }).click();
    // No manual close/back, next-page click, reload, or fallback navigation.
    // The ordinary confirmation must itself complete the return.
    await expect(page).toHaveURL(url => url.pathname === '/app/reports');
  };
  const verifyStatus = async (reportId: string, status: 'approved' | 'remanded') => {
    const observed = await api.from('reports').select('id, status').eq('client_id', clientId).eq('id', reportId).single();
    expect(observed.error?.code ?? null).toBeNull();
    expect(observed.data).toEqual({ id: reportId, status });
  };

  const verifyPendingCount = async (count: number) => {
    const observed = await api.from('reports').select('id', { count: 'exact', head: true })
      .eq('client_id', clientId).is('deleted_at', null).eq('status', 'pending');
    expect(observed.error?.code ?? null).toBeNull();
    expect(observed.count).toBe(count);
  };

  await verifyPendingCount(102);
  await page.goto(`/app/reports?${params}`);
  await assertFilters('pending');
  await assertPage(1, 3, 102, reports.slice(0, 50));
  await toThirdPage();
  await assertPage(3, 3, 102, [first, last]);
  await transition(0, first.id, 'approve');
  await assertFilters('pending');
  await assertPage(3, 3, 101, [last]);
  await expect(details.first()).toBeFocused();
  await verifyStatus(first.id, 'approved');
  await verifyPendingCount(101);

  // Show all statuses so the approved target is reviewable again. This is a
  // separate ordinary user action, not a recovery action after approval.
  // The existing UI calls the actual remand operation '承認取消' and its
  // confirmation '差し戻す'; the native persisted status must be remanded.
  await statusFilter.click();
  await page.getByRole('option', { name: '全て', exact: true }).click();
  await assertFilters('all');
  await assertPage(1, 3, 102, reports.slice(0, 50));
  await toThirdPage();
  await assertPage(3, 3, 102, [first, last]);
  await transition(0, first.id, 'remand');
  await assertFilters('all');
  await assertPage(3, 3, 102, [first, last]);
  await expect(details.nth(1)).toBeFocused();
  await verifyStatus(first.id, 'remanded');

  // One pending row remains on page 3. Approving it must clamp to page 2,
  // retaining the exact filter scope rather than resetting to page 1.
  await statusFilter.click();
  await page.getByRole('option', { name: '承認待ち', exact: true }).click();
  await assertFilters('pending');
  await assertPage(1, 3, 101, reports.slice(0, 50));
  await toThirdPage();
  await assertPage(3, 3, 101, [last]);
  await transition(0, last.id, 'approve');
  await assertFilters('pending');
  await assertPage(2, 2, 100, reports.slice(50, 100));
  await expect(details.first()).toBeFocused();
  await expect(next).toBeDisabled();
  await verifyStatus(last.id, 'approved');
  await verifyStatus(first.id, 'remanded');
  await verifyPendingCount(100);
});

test('同じシフトを通常RPCで作成・編集し、認証済みRESTとシフト画面で照合できる', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  const clientName = 'シフト経路照合用の合成利用者';
  await setupNewOrg(page, owner);
  await registerClient(page, clientName);
  await registerStaff(page, owner.name, owner.email);
  const { api, actorId } = await ordinaryApi(page, owner.email);
  const { orgId, clientId } = await fixtureClient(api, clientName);
  const staff = await api.from('staffs').select('id').eq('organization_id', orgId).eq('user_id', actorId).single();
  expect(staff.error?.code ?? null, 'read the owner’s linked fixture staff').toBeNull();
  const staffId = staff.data?.id;
  if (!staffId) throw new Error('The fixture owner must be linked to a staff member.');
  const serviceType = await api.rpc('create_service_type_atomic', {
    p_organization_id: orgId, p_name: 'シフト経路照合用の合成サービス',
  });
  expect(serviceType.error?.code ?? null, 'create the fixture service type through the normal owner contract').toBeNull();
  const serviceTypeId = serviceType.data;
  if (!serviceTypeId) throw new Error('The fixture service type must have a stable identifier.');

  const date = await localDate(page);
  const makeSchedule = (start: string, end: string) => {
    const start_at = `${date}T${start}:00+09:00`;
    const end_at = `${date}T${end}:00+09:00`;
    return { start_at, end_at, segments: [{ start_at, end_at, service_type_id: serviceTypeId, staffs: [{ staff_id: staffId }] }] };
  };
  const first = makeSchedule('09:00', '10:00');
  const creation = await api.rpc('create_shift_with_segments_atomic', {
    p_org_id: orgId,
    p_payload: { client_id: clientId, title: '合成シフト', status: 'published', ...first },
  });
  expect(creation.error?.code ?? null, 'create the synthetic shift through the documented RPC').toBeNull();
  const shiftId = creation.data;
  if (!shiftId) throw new Error('The normal RPC must return the stable shift ID.');
  const readShift = async () => {
    const result = await api.from('shifts').select('id, client_id, start_at, end_at').eq('id', shiftId).single();
    expect(result.error?.code ?? null, 'read the same shift using ordinary REST').toBeNull();
    expect(result.data?.id).toBe(shiftId);
    expect(result.data?.client_id).toBe(clientId);
    return result.data;
  };
  const firstRead = await readShift();
  expect(Date.parse(firstRead?.start_at ?? '')).toBe(Date.parse(first.start_at));

  const { segments, ...updated } = makeSchedule('09:30', '10:30');
  const edit = await api.rpc('update_shift_with_segments_atomic', {
    p_org_id: orgId, p_shift_id: shiftId, p_update: updated, p_segments: segments,
  });
  expect(edit.error?.code ?? null, 'edit the same shift through the normal RPC').toBeNull();
  expect(edit.data).toEqual([{ id: shiftId, organization_id: orgId }]);
  const updatedRead = await readShift();
  expect(Date.parse(updatedRead?.start_at ?? '')).toBe(Date.parse(updated.start_at));
  expect(Date.parse(updatedRead?.end_at ?? '')).toBe(Date.parse(updated.end_at));

  const query = new URLSearchParams({ shiftId, start: updated.start_at, month: date.slice(0, 7) });
  await page.goto(`/app/shifts/manage?${query}`);
  const dialog = page.getByRole('dialog', { name: '単発シフトの編集・詳細' });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByLabel('開始日時', { exact: true }).first()).toHaveValue(`${date}T09:30`);
  await expect(dialog.getByLabel('終了日時', { exact: true }).first()).toHaveValue(`${date}T10:30`);
});

test('同じ内勤記録を通常RPCで作成し、認証済みRESTと履歴で照合できる', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  const clientName = '内勤経路照合用の合成利用者';
  const title = '内勤経路照合用の会議';
  await setupNewOrg(page, owner);
  await registerClient(page, clientName);
  await registerStaff(page, owner.name, owner.email);
  const { api, actorId } = await ordinaryApi(page, owner.email);
  const { orgId } = await fixtureClient(api, clientName);
  const staff = await api.from('staffs').select('id').eq('organization_id', orgId).eq('user_id', actorId).single();
  expect(staff.error?.code ?? null, 'read the owner’s linked fixture staff').toBeNull();
  const staffId = staff.data?.id;
  if (!staffId) throw new Error('The fixture owner must be linked to a staff member.');
  const date = await localDate(page);
  const created = await api.rpc('save_internal_work_idempotent', {
    p_organization_id: orgId, p_staff_id: staffId, p_idempotency_key: randomUUID(),
    p_title: title, p_work_type: 'meeting', p_start_at: `${date}T11:00:00+09:00`,
    p_end_at: `${date}T12:00:00+09:00`, p_work_hours: 1, p_note: '',
  });
  expect(created.error?.code ?? null, 'create synthetic internal work through the normal RPC').toBeNull();
  const receipt = created.data;
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || typeof receipt.id !== 'string') {
    throw new Error('The normal internal-work RPC must return a stable fixture ID.');
  }
  const record = await api.from('internal_work_records').select('id, staff_id, title, status').eq('id', receipt.id).single();
  expect(record.error?.code ?? null, 'read the exact RPC-created internal work using ordinary REST').toBeNull();
  expect(record.data).toEqual({ id: receipt.id, staff_id: staffId, title, status: 'pending' });

  await page.goto('/app/history');
  const card = page.locator(`[data-record-key="internal:${receipt.id}"]`);
  await expect(card.getByText(title, { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText('内勤記録', { exact: true })).toBeVisible();
});
