import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readCloseInbox, readCloseInboxEntry } from './closeInbox';
import { closeInboxPorts } from './closeInboxPorts';
import Page from './page';

const m = vi.hoisted(() => ({ workspace: vi.fn(), rpc: vi.fn() }));
vi.mock('../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: m.workspace }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: m.rpc }) }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
const id = (n: number) => '50000000-3000-4000-8000-' + String(n).padStart(12, '0');
const workspace = { actorId: id(1), organizationId: id(2), sessionId: id(3) };
const expiresAt = '2099-01-01T05:00:00.000+00:00';
const common = { officeLabel: '合成事業所', workerLabel: '合成職員', expiresAt };
const month = { ...common, caseId: id(4), lane: 'month', target: '2024-02-01' };
const nonwork = { ...common, caseId: id(5), lane: 'nonwork', target: '2024-02-29' };
const page = { status: 'ready', items: [month, nonwork], hasMore: false, expiresAt };
const admission = { status: 'available', lane: 'month', caseId: month.caseId, expiresAt };
const request = (query: Record<string, string> = {}) => Page({ searchParams: Promise.resolve(query) });
const success = (data: unknown) => ({ data, error: null });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  m.workspace.mockResolvedValue(workspace);
  m.rpc.mockResolvedValue(success(page));
});
afterEach(() => vi.unstubAllEnvs());

describe('assigned closing tickets', () => {
  it('opens only admitted lanes using session RPC, without sending proof, guessing, or confirming', async () => {
    const html = renderToStaticMarkup(await request());
    expect(m.rpc).toHaveBeenCalledTimes(2);
    expect(m.rpc).toHaveBeenCalledWith('list_attendance_v2_assigned_close_cases', {
      p_organization_id: workspace.organizationId, p_entry_only: false,
    });
    expect(html).toContain('href="/app/attendance-v2/admin/closing/nonwork/' + nonwork.caseId + '"');
    expect(html).toContain('href="/app/attendance-v2/admin/closing/approved-month/' + month.caseId + '"');
    expect(html).toContain('2024-02-29');
    expect(html).toContain('href="/app/attendance-v2/admin/closing/inbox/month?month=2024-02"');
    expect(html).not.toContain(workspace.organizationId);
    expect(html).not.toContain(workspace.actorId);
    expect(html).not.toContain('password');
  });
  it('keeps both tickets when one label has full-width spaces, matching the individual view', async () => {
    m.rpc.mockResolvedValue(success({ ...page, items: [
      { ...month, officeLabel: '　青葉事業所　', workerLabel: '　合成　職員　' },
      { ...nonwork, officeLabel: '若葉事業所' },
    ] }));
    const result = await readCloseInbox(closeInboxPorts, {});
    expect(result?.items).toEqual([
      { ...month, officeLabel: '青葉事業所', workerLabel: '合成　職員' },
      { ...nonwork, officeLabel: '若葉事業所' },
    ]);
  });
  it('offers one optional check per visible month without probing cases or non-work dates', async () => {
    m.rpc.mockResolvedValue(success({ ...page, items: [nonwork, month, { ...month, caseId: id(11) }] }));
    expect(renderToStaticMarkup(await request()).match(/初回月締めを事前検査/g)).toHaveLength(1);
    m.rpc.mockResolvedValue(success({ ...page, items: [nonwork] }));
    expect(renderToStaticMarkup(await request())).not.toContain('初回月締めを事前検査');
    expect(m.rpc.mock.calls.map(([name]) => name)).toEqual(Array(4).fill('list_attendance_v2_assigned_close_cases'));
  });
  it('binds the next page to the last currently authorized lane and case', async () => {
    const items = Array.from({ length: 20 }, (_, i) => ({ ...nonwork, caseId: id(10 + i) }));
    m.rpc.mockResolvedValue(success({ ...page, items, hasMore: true }));
    const found = await readCloseInbox(closeInboxPorts, { after: month.caseId, lane: month.lane });
    expect(found?.next).toBe('/app/attendance-v2/admin/closing/inbox?after=' + id(29) + '&lane=nonwork');
    expect(m.rpc).toHaveBeenCalledWith('list_attendance_v2_assigned_close_cases', {
      p_organization_id: workspace.organizationId, p_after_case_id: month.caseId, p_after_lane: 'month', p_entry_only: false,
    });
    expect(await readCloseInbox(closeInboxPorts, { after: id(10), lane: 'nonwork' })).toBeNull();
  });
  it('recovers from a consumed cursor only after an independent entry check, with no old item', async () => {
    m.rpc.mockResolvedValueOnce(success(null)).mockResolvedValue(success(admission));
    const html = renderToStaticMarkup(await request({ after: nonwork.caseId, lane: nonwork.lane }));
    expect(html).toContain('最初から読み直す');
    expect(html).not.toContain(nonwork.caseId);
    expect(html).not.toContain(month.caseId);
    expect(m.rpc).toHaveBeenLastCalledWith('list_attendance_v2_assigned_close_cases', {
      p_organization_id: workspace.organizationId, p_entry_only: true,
    });
    m.rpc.mockResolvedValue(success(null));
    await expect(request({ after: nonwork.caseId, lane: nonwork.lane })).rejects.toThrow('not found');
  });
  it('rejects untrusted selectors, cursors, extra native fields, repeated cases and malformed dates', async () => {
    for (const input of [{ lane: 'month' }, { after: id(9) }, { after: id(9), lane: 'payroll' },
      { after: [id(9)], lane: 'month' }, { worker: id(10) }]) {
      expect(await readCloseInbox(closeInboxPorts, input)).toBeNull();
    }
    expect(m.rpc).not.toHaveBeenCalled();
    for (const value of [{ ...page, hasMore: true }, { ...page, items: [month, month] },
      { ...page, items: [{ ...month, target: '2024-02-02' }] },
      { ...page, items: [{ ...month, officeLabel: '　 ' }] },
      { ...page, items: [{ ...nonwork, workerLabel: '\ufeff合成職員' }] },
      { ...page, items: [{ ...month, officeLabel: '合成事業所\t' }] },
      { ...page, items: [{ ...month, workerLabel: '不可\u202e視' }] },
      { ...page, items: [{ ...nonwork, target: '2099-02-13' }] },
      { ...page, items: [{ ...month, reviewId: id(8) }] },
      { ...page, items: [{ ...nonwork, expiresAt: '2022-01-01T00:00:00Z' }] },
      { ...page, expiresAt: '2022-01-01T00:00:00Z' }]) {
      m.rpc.mockResolvedValue(success(value));
      expect(await readCloseInbox(closeInboxPorts, {})).toBeNull();
    }
  });
  it.each(['actorId', 'organizationId', 'sessionId'])('rejects a changed %s before disclosure', async key => {
    m.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
      .mockResolvedValue({ ...workspace, [key]: id(99) });
    await expect(request()).rejects.toThrow('not found');
  });
  it('keeps entry private and waits for other root reads before checking again', async () => {
    m.rpc.mockResolvedValue(success(admission));
    const value = await readCloseInboxEntry(closeInboxPorts);
    expect(value).toMatchObject({ available: true, deadline: Date.parse(expiresAt) });
    expect(JSON.stringify(value)).not.toContain(month.caseId);
    const changed = await readCloseInboxEntry(closeInboxPorts, async () => {
      m.rpc.mockResolvedValue(success({ ...admission, caseId: id(9) }));
    });
    expect(changed).toBeNull();
  });
  it('suppresses failures, concurrent changes and disabling between reads', async () => {
    m.rpc.mockResolvedValueOnce(success(page)).mockResolvedValueOnce(success({ ...page, items: [month] }));
    await expect(request()).rejects.toThrow('not found');
    m.rpc.mockResolvedValueOnce({ data: page, error: { message: 'private' } });
    await expect(request()).rejects.toThrow('not found');
    m.rpc.mockResolvedValueOnce(success(admission));
    expect(await readCloseInboxEntry(closeInboxPorts, async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    })).toBeNull();
    m.rpc.mockClear();
    m.workspace.mockClear();
    await expect(request()).rejects.toThrow('not found');
    expect(m.workspace).not.toHaveBeenCalled();
    expect(m.rpc).not.toHaveBeenCalled();
  });
});
