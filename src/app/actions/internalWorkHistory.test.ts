import { readActionResult } from '@/utils/actionResult';
import { ExpectedActionError } from '@/utils/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ role: 'owner', staffId: 'own-staff' as string | null, queries: [] as Array<{ table: string; filters: Record<string, unknown> }>, assertOrg: vi.fn(), getUser: vi.fn(), create: 'none', view: 'none', rpc: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({
  assertOrgRole: state.assertOrg,
  getAuthedUser: state.getUser,
  assertOrgPermission: vi.fn(),
  createSessionClient: vi.fn(async () => ({ rpc: state.rpc, from: (table: string) => {
    const filters: Record<string, unknown> = {};
    state.queries.push({ table, filters });
    let columns = '';
    function result() {
      if (table === 'organization_members') return { role: state.role };
      if (table === 'organization_member_roles') {
        return [{ organization_roles: { permissions: { internalWork: { create: state.create, view: state.view } } } }];
      }
      if (table === 'staffs' && columns === 'id, name') {
        return [{ id: 'own-staff', name: '本人' }, { id: 'other-staff', name: '同僚' }]
          .filter(row => !filters.id || row.id === filters.id);
      }
      if (table === 'staffs') return state.staffId ? { id: state.staffId } : null;
      return [];
    }
    const response = () => ({ data: result(), error: null });
    const query = {
      select: (value: string) => { columns = value; return query; },
      eq: (name: string, value: unknown) => { filters[name] = value; return query; },
      is: (name: string, value: unknown) => { filters[name] = value; return query; },
      order: () => query, limit: () => query,
      gte: (name: string, value: unknown) => { filters['gte:' + name] = value; return query; },
      lt: (name: string, value: unknown) => { filters['lt:' + name] = value; return query; },
      lte: (name: string, value: unknown) => { filters['lte:' + name] = value; return query; },
      single: async () => response(), maybeSingle: async () => response(),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(response()).then(resolve),
    };
    return query;
  } })),
}));
import { getInternalWorkPageData, getMyInternalWorkHistory, listInternalWorkRecords } from './internalWork';
beforeEach(() => {
  state.queries.length = 0;
  state.create = state.view = 'none';
  state.rpc.mockReset();
  state.role = 'owner';
  state.staffId = 'own-staff';
  state.getUser.mockReset().mockResolvedValue({ id: 'user-1' });
  state.assertOrg.mockReset().mockResolvedValue({ userId: 'user-1' });
});
describe('own internal history access', () => {
  it('returns session expiry before checking membership or starting a query', async () => {
    state.getUser.mockRejectedValueOnce(new ExpectedActionError('SESSION_EXPIRED', '再度ログインしてください'));

    await expect(getMyInternalWorkHistory('org-1')).resolves.toMatchObject({
      ok: false, error: { code: 'SESSION_EXPIRED' },
    });
    expect(state.assertOrg).not.toHaveBeenCalled();
    expect(state.queries).toEqual([]);
  });
  it('does not load records when the organization guard denies access', async () => {
    state.assertOrg.mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', 'この事業所へのアクセス権がありません'));

    await expect(getMyInternalWorkHistory('org-1')).resolves.toMatchObject({
      ok: false, error: { code: 'FORBIDDEN' },
    });
    expect(state.assertOrg).toHaveBeenCalledWith('org-1');
    expect(state.queries).toEqual([]);
  });
  it('keeps owners restricted to their own staff and organization in history', async () => {
    await readActionResult(getMyInternalWorkHistory('org-1', { startAt: 'from', endAt: 'until' }));
    expect(state.assertOrg).toHaveBeenCalledWith('org-1');
    expect(state.queries.find((query) => query.table === 'internal_work_records')?.filters).toEqual({ organization_id: 'org-1', staff_id: 'own-staff', deleted_at: null, 'gte:start_at': 'from', 'lt:start_at': 'until' });
  });
  it('returns no records without a staff mapping or view permission', async () => {
    state.staffId = null;
    expect(await readActionResult(getMyInternalWorkHistory('org-1'))).toEqual([]);
    expect(state.queries.some((query) => query.table === 'internal_work_records')).toBe(false);
    state.staffId = 'own-staff'; state.role = 'member'; state.queries.length = 0;
    expect(await readActionResult(getMyInternalWorkHistory('org-1'))).toEqual([]);
    expect(state.queries.some((query) => query.table === 'internal_work_records')).toBe(false);
  });
});

describe('内勤の作成と履歴の権限', () => {
  const load = () => getInternalWorkPageData('org-1', 'from', 'until', 'other-staff');
  beforeEach(() => { state.role = 'member'; });

  it.each(['assigned', 'all'])('作成のみ (%s) では登録可能な職員だけ取得し、原本や審査履歴を読まない', async scope => {
    state.create = scope;
    const staffOptions = [{ id: 'own-staff', name: '本人' }];
    if (scope === 'all') staffOptions.push({ id: 'other-staff', name: '同僚' });
    expect(await readActionResult(load())).toEqual({ viewScope: 'none', records: [], staffOptions });
    expect(state.queries.find(q => q.table === 'staffs' && 'archived_at' in q.filters)?.filters)
      .toEqual({ organization_id: 'org-1', deleted_at: null, archived_at: null, ...(scope === 'assigned' && { id: 'own-staff' }) });
    await expect(listInternalWorkRecords('org-1', 'from', 'until')).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await readActionResult(getMyInternalWorkHistory('org-1'))).toEqual([]);
    expect(state.queries.some(q => q.table === 'internal_work_records')).toBe(false);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('紐付けのない担当者には代わりの職員を選ばない', async () => {
    state.create = 'assigned';
    state.staffId = null;
    expect(await readActionResult(load())).toEqual({ viewScope: 'none', records: [], staffOptions: [] });
  });

  it('両方の権限がなければ原本を照会せず拒否する', async () => {
    await expect(load()).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(state.queries.some(q => q.table === 'internal_work_records')).toBe(false);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('本人の閲覧のみでは他職員の指定を無視し、作成対象を返さない', async () => {
    state.view = 'assigned';
    expect(await readActionResult(load())).toEqual({ viewScope: 'assigned', records: [], staffOptions: [] });
    expect(state.queries.find(q => q.table === 'internal_work_records')?.filters).toMatchObject({
      organization_id: 'org-1', staff_id: 'own-staff', deleted_at: null,
    });
  });
});
