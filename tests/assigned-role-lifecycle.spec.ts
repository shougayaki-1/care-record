import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { e2eApiPath, e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import type { Database } from '../src/types/database.generated';
import { acceptTerms, clickMenu, generateUser, registerClient, registerStaff, setupNewOrg, signUp } from './helpers';
import { PRESET_STAFF_PERMISSIONS, type RolePermissions } from '../src/utils/permissions';
import { asJson, asNullableRpcArg } from '../src/types/json';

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

async function createRole(api: FixtureApi, orgId: string, name: string, permissions: RolePermissions) {
  const role = await api.rpc('mutate_organization_role_authorized', {
    p_organization_id: orgId, p_role_id: asNullableRpcArg<string>(null), p_action: 'create',
    p_name: name, p_color: asNullableRpcArg<string>(null), p_permissions: asJson(permissions), p_require_preset: false,
  });
  expect(role.error?.code ?? null, 'prepare a normal role through the owner interface').toBeNull();
  if (typeof role.data !== 'string') throw new Error('The ordinary role operation must provide an identifier.');
  return role.data;
}

test('同じ合成事業所で担当・全体・権限なしと退会後の通常画面を照合する', async ({ browser, page }) => {
  test.slow();
  const owner = generateUser();
  const employee = generateUser();
  const assignedRole = '検証用の担当範囲';
  const fullViewRole = '検証用の事業所全体範囲';
  const assignedName = '担当範囲の合成利用者';
  const otherName = '担当外の合成利用者';
  // Keep the ordinary worker signed in while a different ordinary owner changes
  // the actual organization grants; no tokens or browser states are copied.
  const ownerContext = await browser.newContext({ baseURL: e2eAppOrigin, timezoneId: 'Asia/Tokyo' });
  try {
    const admin = await ownerContext.newPage();
    await setupNewOrg(admin, owner);
    await registerClient(admin, assignedName);
    await registerClient(admin, otherName);
    await registerStaff(admin, employee.name);
    await registerStaff(admin, owner.name, owner.email);
    const { api: ownerApi, actorId: ownerId } = await ordinaryApi(admin, owner.email);
    const clients = await ownerApi.from('clients').select('organization_id,id,name').in('name', [assignedName, otherName]);
    expect(clients.error?.code ?? null, 'owner can see both synthetic clients').toBeNull();
    const assigned = clients.data?.find(client => client.name === assignedName);
    const other = clients.data?.find(client => client.name === otherName);
    const orgId = assigned?.organization_id;
    if (!orgId || !assigned || !other || other.organization_id !== orgId) throw new Error('Expected two known clients in the same disposable organization.');
    const staff = await ownerApi.from('staffs').select('id').eq('organization_id', orgId).eq('name', employee.name).single();
    expect(staff.error?.code ?? null, 'read the fixture staff prepared by the owner').toBeNull();
    const staffId = staff.data?.id;
    if (!staffId) throw new Error('Expected a registered staff fixture.');

    const assignedRoleId = await createRole(ownerApi, orgId, assignedRole, PRESET_STAFF_PERMISSIONS);
    const fullViewRoleId = await createRole(ownerApi, orgId, fullViewRole, {
      ...PRESET_STAFF_PERMISSIONS,
      records: { ...PRESET_STAFF_PERMISSIONS.records, view: 'all', create: 'all' },
      shifts: { ...PRESET_STAFF_PERMISSIONS.shifts, view: 'all' },
      internalWork: { ...PRESET_STAFF_PERMISSIONS.internalWork, view: 'all' },
    });

    await clickMenu(admin, 'アカウント・権限管理');
    await expect(admin.getByRole('navigation', { name: '職員・アカウント管理', exact: true })
      .getByRole('link', { name: 'アカウント', exact: true })).toHaveAttribute('aria-current', 'page');
    // The invite dialog uses the roles from the same account overview load
    // that renders the signed-in owner's row.
    const accountContent = admin.getByRole('main');
    await expect(accountContent.getByText(owner.email, { exact: true }).filter({ visible: true })).toBeVisible();
    await admin.getByRole('button', { name: '新しい人を招待', exact: true }).click();
    const invitation = admin.getByRole('dialog', { name: '新しいアカウントの招待', exact: true });
    await expect(invitation).toBeVisible();
    await invitation.getByText(assignedRole, { exact: true }).click();
    await invitation.getByLabel('招待する人の名前').fill(employee.name);
    await invitation.getByLabel('招待先メールアドレス').fill(employee.email);
    await invitation.getByLabel('スタッフ名簿との紐付け').click();
    await admin.getByRole('option', { name: new RegExp(employee.name) }).click();
    await invitation.getByRole('button', { name: '招待リンクを発行' }).click();
    const inviteUrl = new URL(await invitation.locator('input[value^="http"]').inputValue());
    expect(inviteUrl.origin).toBe(e2eAppOrigin);
    expect(inviteUrl.pathname).toBe('/join');
    await page.goto(inviteUrl.toString());
    await page.getByRole('button', { name: '新規登録して参加' }).click();
    await signUp(page, employee.email, employee.password);
    await acceptTerms(page);
    const welcome = page.getByText('ようこそ！');
    const join = page.getByRole('heading', { name: '事業所に参加' });
    await expect(welcome.or(join).first()).toBeVisible({ timeout: 30_000 });
    if (await welcome.isVisible()) {
      await page.getByLabel('氏名').fill(employee.name);
      await page.getByRole('button', { name: '次へ進む' }).click();
    }
    await expect(join).toBeVisible();
    await page.getByRole('button', { name: '参加する' }).click();
    await page.waitForURL('**/app/record');
    const { api: memberApi, actorId } = await ordinaryApi(page, employee.email);

    const assign = async (staffIds: string[]) => {
      const change = await ownerApi.rpc('replace_client_assignments_with_costs_authorized', {
        p_organization_id: orgId, p_client_id: assigned.id, p_staff_ids: staffIds, p_costs: {},
      });
      expect(change.error?.code ?? null, 'the owner changes the ordinary assignment').toBeNull();
    };
    const setGrants = async (roleIds: string[]) => {
      const change = await ownerApi.rpc('account_replace_member_roles', {
        p_organization_id: orgId, p_target_user_id: actorId, p_role_ids: roleIds,
      });
      expect(change.error?.code ?? null, 'the owner changes the ordinary member role grant').toBeNull();
    };
    const expectClients = async (expected: { id: string; name: string }[]) => {
      const rest = await memberApi.from('clients').select('id').in('id', [assigned.id, other.id]);
      expect(rest.error?.code ?? null, 'normal reads complete with the visible subset').toBeNull();
      expect(rest.data?.map(client => client.id).sort()).toEqual(expected.map(client => client.id).sort());
      await page.goto('/app/record');
      await expect(page.getByText('利用者を選択', { exact: true })).toBeVisible({ timeout: 20_000 });
      for (const client of [assigned, other]) {
        const card = page.getByText(`${client.name} 様`, { exact: true });
        if (expected.includes(client)) await expect(card).toBeVisible();
        else await expect(card).toHaveCount(0);
      }
    };

    await assign([staffId]);
    await expectClients([assigned]);
    await page.getByText(`${assignedName} 様`, { exact: true }).click();
    const date = await page.evaluate(() => {
      const date = new Date();
      return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    });
    await page.getByLabel('開始日時', { exact: true }).fill(`${date}T08:00`);
    await page.getByLabel('終了日時', { exact: true }).fill(`${date}T09:00`);
    await page.getByLabel('サービス提供').fill('1');
    await page.getByLabel('精算額').fill('0');
    await page.getByRole('button', { name: '送信', exact: true }).click();
    await page.getByRole('button', { name: '送信する', exact: true }).click();
    await expect(page.getByText('記録を送信しました')).toBeVisible({ timeout: 20_000 });

    const ownRecord = await memberApi.from('reports').select('id, status').eq('client_id', assigned.id).single();
    expect(ownRecord.error?.code ?? null, 'read the new report under the assigned member role').toBeNull();
    const reportId = ownRecord.data?.id;
    if (!reportId) throw new Error('The ordinary accepted submission must have a stable ID.');
    expect(ownRecord.data?.status).toBe('pending');
    await page.goto('/app/history');
    await page.locator(`[data-record-key="report:${reportId}"]`).getByRole('button').click();
    await expect(page).toHaveURL(url => url.searchParams.get('reportId') === reportId);
    await expect(page.getByRole('button', { name: '変更を保存', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '記録を削除' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '承認', exact: true })).toHaveCount(0);
    await page.getByLabel('終了日時', { exact: true }).fill(`${date}T09:30`);
    await page.getByRole('button', { name: '変更を保存', exact: true }).click();
    await expect(page.getByText('承認待ちのまま変更を保存しました', { exact: true })).toBeVisible({ timeout: 20_000 });
    const edited = await memberApi.from('reports').select('id, end_at').eq('id', reportId).single();
    expect(edited.error?.code ?? null, 'read the same edited report').toBeNull();
    expect(edited.data?.id).toBe(reportId);
    expect(Date.parse(edited.data?.end_at ?? '')).toBe(Date.parse(`${date}T09:30:00+09:00`));

    const ownerStaff = await ownerApi.from('staffs').select('id').eq('organization_id', orgId).eq('user_id', ownerId).single();
    expect(ownerStaff.error?.code ?? null, 'read the owner’s fixture staff').toBeNull();
    const ownerStaffId = ownerStaff.data?.id;
    if (!ownerStaffId) throw new Error('The owner must have a linked fixture staff record.');

    // A directly assigned shift, independent of the current client assignment,
    // and one ordinary internal-work record for each real test session.
    const tomorrow = new Date(Date.parse(`${date}T12:00:00+09:00`) + 86_400_000).toISOString().slice(0, 10);
    const createShift = async (clientId: string, assignedStaffId: string) => {
      const startAt = `${tomorrow}T13:00:00+09:00`;
      const endAt = `${tomorrow}T14:00:00+09:00`;
      const saved = await ownerApi.rpc('create_shift_with_segments_atomic', {
        p_org_id: orgId, p_payload: { client_id: clientId, title: '権限照合の合成シフト', status: 'published',
          start_at: startAt, end_at: endAt, segments: [{ start_at: startAt, end_at: endAt, staffs: [{ staff_id: assignedStaffId }] }] },
      });
      expect(saved.error?.code ?? null, 'the owner creates a legitimate fixture shift').toBeNull();
      if (!saved.data) throw new Error('Expected a stable shift ID.');
      return saved.data;
    };
    const createWork = async (api: FixtureApi, ownStaffId: string) => {
      const saved = await api.rpc('save_internal_work_idempotent', {
        p_organization_id: orgId, p_staff_id: ownStaffId, p_idempotency_key: randomUUID(),
        p_title: '権限照合の合成内勤', p_work_type: 'meeting',
        p_start_at: `${date}T14:00:00+09:00`, p_end_at: `${date}T15:00:00+09:00`, p_work_hours: 1, p_note: '',
      });
      expect(saved.error?.code ?? null, 'each ordinary member creates their own synthetic work record').toBeNull();
      const receipt = saved.data;
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || typeof receipt.id !== 'string') throw new Error('Expected a stable work record ID.');
      return receipt.id;
    };
    const ownShift = await createShift(assigned.id, staffId);
    const otherShift = await createShift(other.id, ownerStaffId);
    const ownWork = await createWork(memberApi, staffId);
    const otherWork = await createWork(ownerApi, ownerStaffId);
    const expectData = async (reportVisible: boolean, shifts: string[], work: string[]) => {
      const [report, shiftScope, workScope] = await Promise.all([
        memberApi.from('reports').select('id').eq('id', reportId).maybeSingle(),
        memberApi.from('shifts').select('id').in('id', [ownShift, otherShift]),
        memberApi.from('internal_work_records').select('id').in('id', [ownWork, otherWork]),
      ]);
      expect(report.error?.code ?? null, 'same report read under legitimate grants').toBeNull();
      expect(report.data?.id ?? null).toBe(reportVisible ? reportId : null);
      expect(shiftScope.error?.code ?? null, 'same shift read under legitimate grants').toBeNull();
      expect(shiftScope.data?.map(entry => entry.id).sort()).toEqual([...shifts].sort());
      expect(workScope.error?.code ?? null, 'same work read under legitimate grants').toBeNull();
      expect(workScope.data?.map(entry => entry.id).sort()).toEqual([...work].sort());
    };
    await expectData(true, [ownShift], [ownWork]);
    await setGrants([fullViewRoleId]);
    await expectClients([assigned, other]);
    await expectData(true, [ownShift, otherShift], [ownWork, otherWork]);
    await setGrants([]);
    await expectClients([]);
    await expectData(false, [], []);
    await setGrants([assignedRoleId]);
    await assign([]);
    await expectClients([]);
    // Client removal leaves independent shift assignment and self-owned work intact.
    await expectData(false, [ownShift], [ownWork]);
    await assign([staffId]);
    await expectClients([assigned]);
    await expectData(true, [ownShift], [ownWork]);

    // The staff account retires through its normal product confirmation.
    await page.goto('/app/profile');
    await expect(page.getByRole('heading', { name: 'アカウント設定' })).toBeVisible();
    await page.getByRole('button', { name: '退会する', exact: true }).click();
    await page.getByRole('dialog', { name: 'アカウントの退会' }).getByRole('button', { name: '退会する', exact: true }).click();
    const reauth = page.getByRole('dialog', { name: '本人確認' });
    await reauth.getByLabel('現在のパスワード').fill(employee.password);
    await reauth.getByRole('button', { name: '本人確認する' }).click();
    await expect(page).toHaveURL(url => url.pathname === '/', { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'ログイン', exact: true })).toBeVisible();

    // Read the normal protected entry point after the application signs out.
    // Do not retain, inject, or replay any retired credentials.
    await page.goto('/app/record');
    await expect(page.getByRole('button', { name: 'ログイン', exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(`${assignedName} 様`, { exact: true })).toHaveCount(0);
    const preserved = await ownerApi.from('reports').select('id').eq('id', reportId).single();
    expect(preserved.error?.code ?? null, 'owner can still read the same business record').toBeNull();
    expect(preserved.data?.id).toBe(reportId);
  } finally {
    await ownerContext.close();
  }
});
