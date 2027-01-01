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
import { getInternalWorkPageData, getInternalWorkProxyReturns, getMyInternalWorkHistory, listInternalWorkRecords } from './internalWork';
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

describe('代理で記録した内勤の差戻し', () => {
  const load = (month = '2026-12') => getInternalWorkProxyReturns('org-1', month);
  beforeEach(() => { state.role = 'member'; });

  it.each(['none', 'assigned'])('本人のみ、または作成権限なし (%s) の担当者は照会不可', async scope => {
    state.create = scope;
    state.view = 'all';
    await expect(load()).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('不正な対象月では照会しない', async () => {
    state.create = 'all';
    await expect(load('2026-13')).resolves.toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it.each(['none', 'assigned'])('閲覧範囲 (%s) を拡げず、現在の差戻しと訂正に必要な情報だけ返す', async view => {
    state.create = 'all';
    state.view = view;
    state.staffId = 'cff7e16f-72ac-4705-a22c-a800be9ea23d';
    const details = {
      id: 'd2d10118-837e-44c1-9b71-97b29532fc34', staffId: '00925ffa-ad0c-4f61-ab1a-78079732d07a',
      name: '合成職員', startAt: '2026-12-31T14:30:00Z', endAt: '2026-12-31T15:30:00Z', pin: 'a'.repeat(64), hours: 1,
    };
    const decision = {
      at: '2027-01-01T01:00:00Z', verb: 'remand', reason: '終了時刻を訂正',
      beforeStart: details.startAt, beforeEnd: details.endAt, beforeHours: 1, breakSeconds: 0,
    };
    const returned = {
      ...details, resubmit: true, review: false, status: 'remanded',
      title: '原本の件名', note: '原本のメモ', history: [decision, { ...decision, reason: '以前の訂正理由', verb: 'resubmit' }],
    };
    state.rpc.mockResolvedValue({ data: [returned, { ...returned, staffId: state.staffId },
      { ...returned, review: true }, { ...returned, status: 'pending' }, { ...returned, resubmit: false }] });
    expect(await readActionResult(load())).toEqual([{ ...details, reason: decision.reason }]);
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith('read_attendance_internal', {
      p_org: 'org-1', p_start: '2026-12-01', p_end: '2027-01-01', p_author_only: true,
    });
    expect(state.queries.some(query => query.table === 'internal_work_records')).toBe(false);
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

describe('内勤原本の選択', () => {
  const source = { id: '28800000-0000-4000-8000-000000000123', own: false };
  it('既存の事業所・月範囲・職員条件に正式なIDを加え、作成候補や代わりの原本を取得しない', async () => {
    const result = await readActionResult(getInternalWorkPageData('org-1', 'from', 'until', 'other-staff', source));
    expect(result).toEqual({ viewScope: 'all', records: [], staffOptions: [] });
    expect(state.queries.find(q => q.table === 'internal_work_records')?.filters).toEqual({
      organization_id: 'org-1', deleted_at: null, staff_id: 'other-staff', id: source.id,
      'gte:end_at': 'from', 'lte:start_at': 'until',
    });
    expect(state.queries.some(q => q.table === 'staffs' && 'archived_at' in q.filters)).toBe(false);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('管理者がマイ勤怠から開いても本人に限定する', async () => {
    await readActionResult(getInternalWorkPageData('org-1', 'from', 'until', null, { ...source, own: true }));
    expect(state.queries.find(q => q.table === 'internal_work_records')?.filters).toMatchObject({
      organization_id: 'org-1', staff_id: 'own-staff', id: source.id,
    });
  });

  it('閲覧範囲が失効した場合や指定不正の場合は原本の照会自体を行わない', async () => {
    state.role = 'member';
    state.view = 'assigned';
    const load = (id: string) => getInternalWorkPageData('org-1', 'from', 'until', 'other-staff', { ...source, id });
    await expect(load('')).resolves.toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect((await readActionResult(load(source.id))).records).toEqual([]);
    state.staffId = null;
    expect((await readActionResult(load(source.id))).records).toEqual([]);
    state.view = 'none';
    await expect(load(source.id)).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(state.queries.some(q => q.table === 'internal_work_records')).toBe(false);
    expect(state.rpc).not.toHaveBeenCalled();
  });
});
