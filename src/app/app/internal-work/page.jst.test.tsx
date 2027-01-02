// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InternalWorkRecord } from '@/app/actions/internalWork';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { FULL_PERMISSIONS } from '@/utils/permissions';

const { load, returns, showToast, access } = vi.hoisted(() => ({
  load: vi.fn(), returns: vi.fn(), showToast: vi.fn(), access: { view: 'all', create: 'all' },
}));
vi.mock('@/app/actions/internalWork', () => ({ getInternalWorkPageData: load, getInternalWorkProxyReturns: returns }));
vi.mock('@/app/actions/attendanceWork', () => ({ saveWork: vi.fn(), findWorkReceipts: vi.fn() }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({
  currentOrg: { id: 'synthetic-org', role: 'owner', effectivePermissions: { ...FULL_PERMISSIONS, internalWork: access } }, loading: false,
}) }));
vi.mock('@/utils/recordFeedUpdates', () => ({ subscribeRecordFeed: () => () => {} }));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => null }));
vi.mock('@/components/internal-work/InternalWorkDialog', () => ({
  default: ({open,mcpPrefill,onSaved}:{open:boolean;mcpPrefill?:boolean;onSaved:(receipt?:{organizationId:string;staffId:string;requestId:string;recordId:string;scope:'own'|'admin'})=>void}) => open&&mcpPrefill?<div data-testid="prefill-dialog">候補入力
    <button onClick={()=>onSaved({organizationId:'synthetic-org',staffId:'self-staff',requestId:'own-request',recordId:'own-record',scope:'own'})}>本人保存結果</button>
    <button onClick={()=>onSaved({organizationId:'synthetic-org',staffId:'other-staff',requestId:'proxy-request',recordId:'proxy-record',scope:'admin'})}>代理保存結果</button>
    <button onClick={()=>onSaved()}>照会対象外の保存結果</button>
  </div>:null, internalWorkTypes: [{ value: 'meeting', label: '会議' }],
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));

import InternalWorkPage from './page';

const record = {
  id: 'synthetic-record', organization_id: 'synthetic-org', staff_id: 'synthetic-staff',
  title: '合成の内勤実績', work_type: 'meeting', start_at: '2026-12-31T14:55:00Z',
  end_at: '2026-12-31T15:05:00Z', work_hours: 0.25, status: 'approved', note: null,
  staffs: { name: '合成職員' },
} satisfies InternalWorkRecord;

beforeEach(() => {
  vi.clearAllMocks();
  access.view = access.create = 'all';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type TestRecord = Omit<InternalWorkRecord, 'start_at' | 'end_at'> & {
  start_at?: string | null;
  end_at?: string | null;
};

function renderRecord(value: TestRecord = record) {
  load.mockResolvedValue({ ok: true, data: { viewScope: 'all', records: [value], staffOptions: [] } });
  render(<ThemeProvider theme={theme}><InternalWorkPage /></ThemeProvider>);
}

describe('内勤履歴の保存済み日時', () => {
  it('lists the JST year rollover on the same actual read path', async () => {
    renderRecord();
    expect(await screen.findByText('合成の内勤実績')).toBeTruthy();
    expect(screen.getByText('2026/12/31 23:55:00 〜 2027/1/1 00:05')).toBeTruthy();
    expect(screen.getByText('合成職員')).toBeTruthy();
    expect(screen.getByText('承認済み')).toBeTruthy();
    expect(screen.getByText('0.25h')).toBeTruthy();
    expect(load).toHaveBeenCalledExactlyOnceWith(
      'synthetic-org', '2026-11-30T15:00:00.000Z', '2026-12-31T14:59:59.999Z', null,
    );
  });

  it('keeps a compact end time when two stored offsets fall on the same JST date', async () => {
    renderRecord({ ...record, start_at: '2026-12-31T09:15:00+09:00', end_at: '2026-12-31T00:30:00+00:00' });
    expect(await screen.findByText('2026/12/31 9:15:00 〜 09:30')).toBeTruthy();
  });

  it.each([
    ['missing', null, undefined],
    ['uninterpretable', 'not-a-time', '2026-12-31T09:30:00'],
  ])('does not invent timestamps from %s values', async (_case, start_at, end_at) => {
    renderRecord({ ...record, start_at, end_at });
    expect(await screen.findByText('— 〜 —')).toBeTruthy();
  });

  it('preserves the date of a valid end when the start is absent', async () => {
    renderRecord({ ...record, start_at: null });
    expect(await screen.findByText('— 〜 2027/1/1 00:05')).toBeTruthy();
  });
});

describe('内勤履歴の対象月', () => {
  it('defaults to the JST month and sends the selected month’s JST overlap bounds', async () => {
    vi.setSystemTime(new Date('2026-12-31T15:10:00Z')); // 2027/1/1 00:10 JST.
    const previous = { ...record, id: 'dec', title: '12月内に終わった内勤', start_at: '2026-12-31T14:30:00Z', end_at: '2026-12-31T14:59:59.999Z' };
    const overnight = { ...record, id: 'overnight', title: '年をまたいだ内勤' };
    const leapLastDay = { ...record, id: 'leap', title: 'うるう日の内勤', start_at: '2028-02-29T14:30:00Z', end_at: '2028-02-29T14:59:59.999Z' };
    const march = { ...record, id: 'mar', title: '3月の内勤', start_at: '2028-02-29T15:00:00Z', end_at: '2028-02-29T15:30:00Z' };
    // Mirror the existing read action's inclusive overlap filters with local synthetic rows.
    load.mockImplementation(async (_org, startAt: string, endAt: string) => ({
      ok: true, data: {
        viewScope: 'all', records: [previous, overnight, leapLastDay, march].filter(
          (item) => Date.parse(item.end_at) >= Date.parse(startAt) && Date.parse(item.start_at) <= Date.parse(endAt),
        ),
        staffOptions: [],
      },
    }));
    render(<ThemeProvider theme={theme}><InternalWorkPage /></ThemeProvider>);

    expect(await screen.findByText('年をまたいだ内勤')).toBeTruthy();
    expect(screen.queryByText('12月内に終わった内勤')).toBeNull();
    expect(load).toHaveBeenCalledExactlyOnceWith(
      'synthetic-org', '2026-12-31T15:00:00.000Z', '2027-01-31T14:59:59.999Z', null,
    );

    fireEvent.change(screen.getByDisplayValue('2027-01'), { target: { value: '2028-02' } });
    expect(await screen.findByText('うるう日の内勤')).toBeTruthy();
    expect(screen.queryByText('年をまたいだ内勤')).toBeNull();
    expect(screen.queryByText('3月の内勤')).toBeNull();
    expect(load).toHaveBeenLastCalledWith(
      'synthetic-org', '2028-01-31T15:00:00.000Z', '2028-02-29T14:59:59.999Z', null,
    );
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('代理入力の差戻し', () => {
  it.each(['none', 'assigned'])('閲覧範囲が %s の場合も対象月を選択でき、審査履歴や承認は表示しない', async view => {
    access.view = view;
    load.mockResolvedValue({ ok: true, data: { viewScope: view, records: [], staffOptions: [] } });
    returns.mockResolvedValueOnce({ ok: true, data: [{
      id: record.id, staffId: record.staff_id, name: record.staffs.name, pin: 'a'.repeat(64),
      startAt: record.start_at, endAt: record.end_at, hours: record.work_hours, reason: '終了の確認',
    }] }).mockResolvedValue({ ok: true, data: [] });
    const page = render(<ThemeProvider theme={theme}><InternalWorkPage /></ThemeProvider>);
    expect(await screen.findByText(/差戻し理由.*終了の確認/)).toBeTruthy();
    expect(returns).toHaveBeenCalledExactlyOnceWith('synthetic-org', '2026-12');
    expect(screen.getByRole('button', { name: '内勤を再申請' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '内勤を承認' })).toBeNull();
    expect(screen.queryByText(/内勤の承認・訂正履歴/)).toBeNull();
    expect(screen.queryByText(record.title)).toBeNull();
    fireEvent.change(screen.getByDisplayValue('2026-12'), { target: { value: '2027-01' } });
    expect(await screen.findByText('この月の代理入力に差戻しはありません。')).toBeTruthy();
    expect(returns).toHaveBeenLastCalledWith('synthetic-org', '2027-01');
    expect(screen.queryByText(/終了の確認/)).toBeNull();
    access.create = 'assigned';
    page.rerender(<ThemeProvider theme={theme}><InternalWorkPage /></ThemeProvider>);
    expect(screen.queryByText('代理で記録した内勤の差戻し')).toBeNull();
    await screen.findByText(view === 'none' ? '内勤履歴の閲覧権限はありません。' : 'この月の内勤実績はありません');
  });
});

describe('内勤の登録と履歴の区別', () => {
  it.each(['none', 'all'])('画面に残った権限 (%s) にかかわらず、作成のみの場合は履歴を表示しない', async view => {
    access.view = view;
    access.create = 'assigned';
    load.mockResolvedValue({ ok: true, data: {
      viewScope: 'none', records: [], staffOptions: [{ id: record.staff_id, name: record.staffs.name }],
    } });
    render(<ThemeProvider theme={theme}><InternalWorkPage /></ThemeProvider>);
    expect(await screen.findByText('内勤履歴の閲覧権限はありません。')).toBeTruthy();
    expect(screen.queryByDisplayValue('2026-12')).toBeNull();
    expect(screen.queryByText('この月の内勤実績はありません')).toBeNull();
    expect(screen.getByRole('button', { name: '新規記録' }).hasAttribute('disabled')).toBe(false);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('本人紐付けがない場合は登録を無効にして案内を出す', async () => {
    access.view = 'none';
    access.create = 'assigned';
    load.mockResolvedValue({ ok: true, data: { viewScope: 'none', records: [], staffOptions: [] } });
    render(<ThemeProvider theme={theme}><InternalWorkPage /></ThemeProvider>);
    expect(await screen.findByText(/記録できるスタッフがいません/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '新規記録' }).hasAttribute('disabled')).toBe(true);
  });

  it('閲覧権限の失効時は再取得中も以前の履歴を残さない', async () => {
    load.mockResolvedValueOnce({ ok: true, data: { viewScope: 'all', records: [record], staffOptions: [] } })
      .mockResolvedValueOnce({ ok: true, data: { viewScope: 'none', records: [], staffOptions: [] } });
    const page = render(<ThemeProvider theme={theme}><InternalWorkPage /></ThemeProvider>);
    expect(await screen.findByText(record.title)).toBeTruthy();
    access.view = 'none';
    page.rerender(<ThemeProvider theme={theme}><InternalWorkPage /></ThemeProvider>);
    expect(screen.queryByText(record.title)).toBeNull();
    expect(await screen.findByText('内勤履歴の閲覧権限はありません。')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('勤務から内勤原本への移動', () => {
  const staff = '28800000-0000-4000-8000-000000000021';
  const original = '28800000-0000-4000-8000-000000000022';
  const path = '/app/internal-work?month=2026-12&fromWork=work&staff=' + staff
    + '&start=2027-01-01&end=2027-02-01&day=2027-01-01&view=list&filter=discard#internal-';
  afterEach(() => { window.history.replaceState(null, '', '/'); });

  it('日またぎの原本だけを読んで選択し、元の職員・勤務月・表示方法を含めて戻る', async () => {
    window.history.replaceState(null, '', path + original);
    renderRecord({ ...record, id: original, staff_id: staff, note: '合成の原本メモ' });
    expect(await screen.findByText('合成の原本メモ')).toBeTruthy();
    expect(load).toHaveBeenCalledExactlyOnceWith(
      'synthetic-org', '2026-11-30T15:00:00.000Z', '2026-12-31T14:59:59.999Z',
      staff, { id: original, own: false },
    );
    // Focus is applied by the post-render effect after the original is loaded.
    await waitFor(() => expect(document.activeElement?.id).toBe('internal-' + original));
    expect(screen.queryByRole('button', { name: '新規記録' })).toBeNull();
    expect(screen.queryByText(/記録できるスタッフがいません/)).toBeNull();
    expect(screen.getByText(/種別\s+会議/)).toBeTruthy();
    const back = new URL((screen.getByRole('link', { name: '元の勤務へ戻る' }) as HTMLAnchorElement).href);
    expect(back.pathname).toBe('/app/attendance-v2/work');
    expect(Object.fromEntries(back.searchParams)).toEqual({
      staff, start: '2027-01-01', end: '2027-02-01', day: '2027-01-01', view: 'list',
    });
  });

  it.each(['bad', ''])('不正または欠落したID %s を全員の履歴に読み替えない', async id => {
    window.history.replaceState(null, '', path + id);
    renderRecord();
    expect(await screen.findByText('内勤原本の指定を確認してください。')).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
  });

  it('失効した原本の代わりに他の職員や別の記録を開かない', async () => {
    window.history.replaceState(null, '', path + original);
    renderRecord({ ...record, id: original, note: '別の職員' });
    expect(await screen.findByText('指定された内勤原本を確認できません。')).toBeTruthy();
    expect(screen.queryByText('別の職員')).toBeNull();
    expect(screen.queryByText(record.title)).toBeNull();
  });
});

it('opens the selected internal history details without immediately mounting each long form', async () => {
  renderRecord({ ...record, note: '合成のメモ' });
  expect(await screen.findByText(record.title)).toBeTruthy();
  expect(screen.queryByText('合成のメモ')).toBeNull();
  const details = screen.getByText('詳細・履歴').closest('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(await screen.findByText('合成のメモ')).toBeTruthy();
  expect(load).toHaveBeenCalledOnce();
});

describe('MCP internal-work handoff',()=>{
  it('opens existing authorized dialog from the bounded prefill coordinate',async()=>{
    const previous=location.href;
    try{
      history.replaceState(null,'','/app/internal-work?month=2027-01&mcpPrefill=1');
      renderRecord();
      expect(await screen.findByTestId('prefill-dialog')).toBeTruthy();
    }finally{history.replaceState(null,'',previous);}
  });
  it('displays the scope of the confirmed save instead of choosing from UI role',async()=>{
    const previous=location.href;
    try{
      history.replaceState(null,'','/app/internal-work?month=2027-01&mcpPrefill=1');
      renderRecord();
      fireEvent.click(await screen.findByRole('button',{name:'本人保存結果'}));
      expect(screen.getByText(/"request_id":"own-request","scope":"own"/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button',{name:'代理保存結果'}));
      expect(screen.getByText(/"request_id":"proxy-request","scope":"admin"/)).toBeTruthy();
      expect(screen.queryByText(/"request_id":"own-request"/)).toBeNull();
      fireEvent.click(screen.getByRole('button',{name:'照会対象外の保存結果'}));
      expect(screen.queryByText(/"request_id":"proxy-request"/)).toBeNull();
    }finally{history.replaceState(null,'',previous);}
  });
  it('never opens a prefill form without current create permission',async()=>{
    const previous=location.href;
    try{
      access.create='none';
      history.replaceState(null,'','/app/internal-work?month=2027-01&mcpPrefill=1');
      renderRecord();
      await screen.findByText('合成の内勤実績');
      expect(screen.queryByTestId('prefill-dialog')).toBeNull();
    }finally{history.replaceState(null,'',previous);}
  });
});
