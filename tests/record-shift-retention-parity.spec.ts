import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { createServerClient } from '@supabase/ssr';
import { e2eApiPath, e2eAppOrigin } from '../scripts/e2e/rewrites.mjs';
import type { Database } from '../src/types/database.generated';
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
  const fetchAuthenticated = (input: RequestInfo | URL, init?: RequestInit) => {
    const target = new URL(input instanceof Request ? input.url : input);
    if (target.origin !== e2eAppOrigin || !target.pathname.startsWith(`${e2eApiPath}/`) || target.username || target.password) {
      throw new Error('A request outside the disposable Supabase rewrite was blocked.');
    }
    return fetch(input, { ...init, redirect: 'error' });
  };
  const api = createServerClient<Database>(endpoint, anonKey, {
    cookies: {
      getAll: async () => page.context().cookies(e2eAppOrigin),
      setAll: () => { throw new Error('This comparison must not change the browser session.'); },
    },
    global: { fetch: fetchAuthenticated },
  });

  const identity = await api.auth.getUser();
  expect(Boolean(identity.error), 'owner must still have a genuine session').toBe(false);
  expect(identity.data.user?.email).toBe(expectedEmail);
  const actorId = identity.data.user?.id;
  if (!actorId) throw new Error('The fixture must have a stable authenticated identity.');
  return { api, actorId, fetchAuthenticated };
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

async function seedApprovedRetention(organizationId: string, resource: 'report' | 'shift') {
  const target = new URL(process.env.E2E_SUPABASE_TARGET_URL ?? e2eAppOrigin);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (process.env.APP_ENV !== 'test' || process.env.E2E_TEST_ENV !== 'true'
    || process.env.EXTERNAL_INTEGRATIONS_ENABLED !== 'false' || target.protocol !== 'http:'
    || target.hostname !== '127.0.0.1' || !target.port || target.origin === e2eAppOrigin
    || target.pathname !== '/' || target.username || target.password || target.search || target.hash || !key) {
    throw new Error('Retention fixture setup requires the runner-created disposable database.');
  }
  // Fixture preparation only: model an existing policy for this new synthetic organization.
  // Its approval workflow is outside this test, and the user-facing Actions still enforce it.
  const setup = createClient<Database>(target.origin, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.origin !== target.origin || url.pathname !== '/rest/v1/retention_policies'
          || (init?.method ?? (input instanceof Request ? input.method : undefined)) !== 'POST') {
          throw new Error('The privileged fixture client is limited to preparing retention policy.');
        }
        return fetch(input, { ...init, redirect: 'error' });
      },
    },
  });
  const seeded = await setup.from('retention_policies').insert({
    organization_id: organizationId, resource_type: resource, retention_years: 6, legal_basis: '合成試験専用の保持方針',
  });
  expect(seeded.error?.code ?? null, 'prepare one synthetic approved retention policy').toBeNull();
}

test('承認待ちの同じ記録を編集し、添付を読み戻した後、論理削除できる', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  const name = '記録変更の合成利用者';
  await setupNewOrg(page, owner);
  await registerStaff(page, owner.name, owner.email);
  await registerClient(page, name);
  const { api, fetchAuthenticated } = await ordinaryApi(page, owner.email);
  const { orgId, clientId } = await fixtureClient(api, name);
  await seedApprovedRetention(orgId, 'report');
  const date = await localDate(page);

  await clickMenu(page, '記録を作成');
  await page.getByText(`${name} 様`, { exact: true }).click();
  await expect(page.getByRole('heading', { name: `${name} 様` })).toBeVisible();
  await page.getByLabel('開始日時', { exact: true }).fill(`${date}T08:00`);
  await page.getByLabel('終了日時', { exact: true }).fill(`${date}T09:00`);
  await page.getByLabel('サービス提供').fill('1');
  await page.getByLabel('精算額').fill('0');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await page.getByRole('button', { name: '送信する', exact: true }).click();
  await expect(page.getByText('記録を送信しました')).toBeVisible({ timeout: 20_000 });

  const report = await api.from('reports').select('id, status, end_at').eq('client_id', clientId).single();
  expect(report.error?.code ?? null, 'discover the exact new report through normal REST').toBeNull();
  const reportId = report.data?.id;
  if (!reportId) throw new Error('The fixture report must have a stable ID.');
  expect(report.data?.status).toBe('pending');
  expect(Date.parse(report.data?.end_at ?? '')).toBe(Date.parse(`${date}T09:00:00+09:00`));

  await clickMenu(page, '未承認・差戻し');
  await page.getByRole('button', { name: '詳細', exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('reportId') === reportId);
  await page.getByLabel('終了日時', { exact: true }).fill(`${date}T09:30`);
  await page.getByRole('button', { name: '変更を保存', exact: true }).click();
  await expect(page.getByText('承認待ちのまま変更を保存しました', { exact: true })).toBeVisible({ timeout: 20_000 });
  const edited = await api.from('reports').select('id, status, end_at').eq('id', reportId).single();
  expect(edited.error?.code ?? null, 'read back the edited report via normal REST').toBeNull();
  expect(edited.data?.id).toBe(reportId);
  expect(edited.data?.status).toBe('pending');
  expect(Date.parse(edited.data?.end_at ?? '')).toBe(Date.parse(`${date}T09:30:00+09:00`));

  const fixture = await sharp({ create: { width: 116, height: 52, channels: 3, background: '#26a868' } }).png().toBuffer();
  const attachment = page.locator('input[type=file][accept="image/*"]');
  await expect(attachment).toBeEnabled();
  await attachment.setInputFiles({ name: 'synthetic-solid.png', mimeType: 'image/png', buffer: fixture });
  await expect(page.getByText('画像をアップロードしました', { exact: true })).toBeVisible({ timeout: 30_000 });

  const image = await api.from('report_images').select('id, report_id, storage_path').eq('report_id', reportId).single();
  expect(image.error?.code ?? null, 'read the published attachment metadata').toBeNull();
  expect(image.data?.report_id).toBe(reportId);
  if (!image.data?.id || !image.data.storage_path) throw new Error('The ordinary upload must produce one attachment.');
  const signed = await api.storage.from('report-images').createSignedUrl(image.data.storage_path, 60);
  expect(Boolean(signed.error), 'sign a normal read for the saved synthetic attachment').toBe(false);
  if (!signed.data?.signedUrl) throw new Error('Signing must produce a URL for this attachment.');
  const retrieved = await fetchAuthenticated(signed.data.signedUrl, { cache: 'no-store' });
  expect(retrieved.ok).toBe(true);
  const dimensions = await sharp(Buffer.from(await retrieved.arrayBuffer())).metadata();
  expect([dimensions.format, dimensions.width, dimensions.height]).toEqual(['webp', 116, 52]);

  await page.reload();
  const displayed = page.locator('h6').filter({ hasText: '画像添付' }).locator('..').locator('img');
  await expect.poll(() => displayed.first().evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
    .toEqual([116, 52]);

  await page.getByRole('button', { name: '記録を削除' }).click();
  await page.getByRole('dialog', { name: '記録の削除' }).getByRole('button', { name: '削除する' }).click();
  await expect(page.getByText('削除しました', { exact: true })).toBeVisible({ timeout: 20_000 });
  const remaining = await api.from('reports').select('id').eq('id', reportId).is('deleted_at', null).maybeSingle();
  expect(remaining.error?.code ?? null, 'confirm the exact deleted record is no longer active').toBeNull();
  expect(remaining.data).toBeNull();
});

test('同じシフトの画面編集と論理削除を認証済みRESTで照合できる', async ({ page }) => {
  test.slow();
  const owner = generateUser();
  const clientName = 'シフト変更の合成利用者';
  await setupNewOrg(page, owner);
  await registerClient(page, clientName);
  await registerStaff(page, owner.name, owner.email);
  const { api, actorId } = await ordinaryApi(page, owner.email);
  const { orgId, clientId } = await fixtureClient(api, clientName);
  await seedApprovedRetention(orgId, 'shift');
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

  const query = new URLSearchParams({ shiftId, start: first.start_at, month: date.slice(0, 7) });
  await page.goto(`/app/shifts/manage?${query}`);
  const dialog = page.getByRole('dialog', { name: '単発シフトの編集・詳細' });
  // The required outer field has a visible asterisk in its rendered label.
  const ends = dialog.getByLabel(/^終了日時(?:\s*\*)?$/);
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  // In addition to the parent shift, move the service segment's end to the same time.
  await expect(ends).toHaveCount(2);
  await ends.first().fill(`${date}T10:15`);
  await ends.last().fill(`${date}T10:15`);
  await dialog.getByRole('button', { name: '変更を保存', exact: true }).click();
  await expect(page.getByText('シフト情報を保存しました', { exact: true })).toBeVisible({ timeout: 20_000 });
  const updated = await readShift();
  expect(Date.parse(updated?.end_at ?? '')).toBe(Date.parse(`${date}T10:15:00+09:00`));

  await page.goto(`/app/shifts/manage?${query}`);
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(ends.first()).toHaveValue(`${date}T10:15`);
  await dialog.getByRole('button', { name: 'この予定を削除' }).click();
  await page.getByRole('dialog', { name: 'シフトの削除' }).getByRole('button', { name: '削除する' }).click();
  await expect(page.getByText('シフトを削除しました', { exact: true })).toBeVisible({ timeout: 20_000 });
  const remaining = await api.from('shifts').select('id').eq('id', shiftId).is('deleted_at', null).maybeSingle();
  expect(remaining.error?.code ?? null, 'confirm the exact shift is no longer active').toBeNull();
  expect(remaining.data).toBeNull();
});
