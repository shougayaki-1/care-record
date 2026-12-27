// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SelfAttendanceSourceSnapshot } from '@/features/attendance-v2/self-service/projectSelfAttendanceView';
import { readSelfAttendancePage, type CurrentSelfAttendanceScope, type SelfAttendancePageReads } from './readSelfAttendancePage';
import { SelfAttendancePageView } from './SelfAttendancePageView';

afterEach(cleanup);

const now = new Date('2026-12-31T15:00:00Z');
const period = { startDate: '2027-01-01', endDate: '2027-01-31' };
const scope = { tenantId: 'synthetic-org', organizationId: 'synthetic-org', staffId: 'synthetic-staff' };
const binding: CurrentSelfAttendanceScope = {
  actorId: 'synthetic-actor', scope, mode: 'formal', projection: 'current', modeVersion: 2, grantVersion: 5,
};
const snapshot: SelfAttendanceSourceSnapshot = {
  scope, period, complete: true, capturedAt: '2026-12-31T15:05:00Z',
  attendance: { revision: 'synthetic-actual-revision', summary: { state: 'current', workedSeconds: 0, overtimeSeconds: null } },
  shifts: { revision: 'synthetic-plan-revision', rows: [
    { scope, sourceKey: 'synthetic-shift-id', startAt: '2027-01-04T01:00:00Z', endAt: '2027-01-04T02:00:00Z', state: 'changed' },
  ] },
  applications: { revision: 'synthetic-application-revision', rows: [
    { scope, sourceKey: 'a1', kind: 'correction', submittedAt: '2026-12-31T22:00:00Z',
      status: 'returned', responseDueAt: '2027-01-09T01:00:00Z' },
    { scope, sourceKey: 'a2', kind: 'leave', submittedAt: '2027-01-01T01:00:00Z',
      status: 'approved', attendanceEffect: { state: 'included', revision: 'synthetic-actual-revision' } },
  ] },
};
const fresh = {
  binding, period, snapshotVersion: 17, headVersion: 44,
  currentRevisions: { attendance: snapshot.attendance.revision, shifts: snapshot.shifts.revision, applications: snapshot.applications.revision },
};
const accepted = { binding, snapshotVersion: 17, headVersion: 44, snapshot };

function reads(overrides: Partial<SelfAttendancePageReads> = {}) {
  return {
    resolveCurrentSelfScope: vi.fn<SelfAttendancePageReads['resolveCurrentSelfScope']>(async () => binding),
    readScopedPeriod: vi.fn<SelfAttendancePageReads['readScopedPeriod']>(async () => accepted),
    recheckScopedPeriod: vi.fn<SelfAttendancePageReads['recheckScopedPeriod']>(async () => fresh),
    ...overrides,
  };
}

describe('self-attendance monthly server read and page view (#306)', () => {
  it('serves JST January at the UTC New Year boundary and only serializes the projected self view', async () => {
    const deps = reads();
    const page = await readSelfAttendancePage(undefined, now, deps);
    expect(deps.readScopedPeriod).toHaveBeenCalledExactlyOnceWith(binding, period);
    expect(deps.recheckScopedPeriod).toHaveBeenCalledExactlyOnceWith(binding, period);
    if (page.state !== 'visible') throw new Error('expected authorized self page');
    const serialized = JSON.stringify(page);
    for (const privateValue of [scope.staffId, scope.tenantId, binding.actorId, 'synthetic-actual-revision', 'synthetic-shift-id', 'snapshotVersion', 'headVersion']) {
      expect(serialized).not.toContain(privateValue);
    }
    render(<SelfAttendancePageView page={page} />);
    expect(screen.getByRole('heading', { name: 'マイ勤怠' })).toBeTruthy();
    const nav = within(screen.getByRole('navigation', { name: 'マイ勤怠の対象月' }));
    expect(nav.getByRole('link', { name: '前の月' }).getAttribute('href')).toBe('/app/attendance-v2/me?month=2026-12');
    expect(nav.getByRole('link', { name: '次の月' }).getAttribute('href')).toBe('/app/attendance-v2/me?month=2027-02');
    expect(serialized).not.toContain('workedSeconds');
    expect(serialized).not.toContain('overtimeSeconds');
    expect(screen.queryByText('0時間0分')).toBeNull();
    expect(screen.getByText(/必要な承認がすべて完了したことを確認できない/)).toBeTruthy();
    expect(screen.getByText(/変更あり/)).toBeTruthy();
    expect(screen.getByText('勤怠訂正：差戻し・要対応')).toBeTruthy();
    expect(screen.getByText('表示中の勤怠への反映は未確認')).toBeTruthy();
    expect(screen.queryByText('表示中の勤怠に反映済み')).toBeNull();
    expect(screen.getByText(/^対応期限：/)).toBeTruthy();
    const jump = screen.getByRole('button', { name: '差戻し1件の申請状況を確認' });
    expect(jump.getAttribute('aria-controls')).toBe(screen.getByRole('heading', { name: '申請状況・対応期限' }).id);
    fireEvent.click(jump);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: '申請状況・対応期限' }));
    expect(screen.queryByText('表示中の勤怠への反映は未確認')).toBeNull();
    expect(screen.getByText('勤怠訂正：差戻し・要対応')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'すべての申請' }));
    expect(screen.getByText('表示中の勤怠への反映は未確認')).toBeTruthy();
    expect(screen.getByText(/最も早い対応期限/).textContent).toContain('2027/01/09 10:00');
  });

  it('selects the leave-only filter and clears it when a new snapshot arrives', async () => {
    const deps = reads();
    const page = await readSelfAttendancePage(undefined, now, deps);
    if (page.state !== 'visible' || page.view.state !== 'ready') throw new Error('expected authorized self page');
    const view = { ...page.view, applications: page.view.applications.map(row => ({ ...row, kind: 'leave' as const })) };
    const { rerender } = render(<SelfAttendancePageView page={{ ...page, view }} />);
    fireEvent.click(screen.getByRole('button', { name: '差戻し1件の申請状況を確認' }));
    expect(screen.getByRole('button', { name: '差戻しの休暇（1件）' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('休暇：承認済み')).toBeNull();
    rerender(<SelfAttendancePageView page={{ ...page, view: { ...view, snapshotAt: '2027-01-11T00:00:00Z' } }} />);
    expect(screen.getByText('休暇：承認済み')).toBeTruthy();
    expect(deps.readScopedPeriod).toHaveBeenCalledTimes(1);
  });

  it('does not confuse a source being recalculated with a current amount lacking all approvals', async () => {
    const updates: SelfAttendanceSourceSnapshot = {
      ...snapshot, attendance: { ...snapshot.attendance, summary: { state: 'updating' } },
    };
    const page = await readSelfAttendancePage(undefined, now,
      reads({ readScopedPeriod: async () => ({ ...accepted, snapshot: updates }) }));
    if (page.state !== 'visible') throw new Error('expected still-authorized page');
    render(<SelfAttendancePageView page={page} />);
    expect(screen.getByText(/変更を反映中/)).toBeTruthy();
    expect(screen.queryByText(/必要な承認がすべて完了したことを確認できない/)).toBeNull();
    expect(screen.queryByText('0時間0分')).toBeNull();
  });

  it.each(['2027-00', '2027-2', '2026-13', ['2027-01', '2027-02']])('rejects invalid month input before any read', async query => {
    const deps = reads();
    expect(await readSelfAttendancePage(query, now, deps)).toEqual({ state: 'unavailable' });
    expect(deps.resolveCurrentSelfScope).not.toHaveBeenCalled();
    expect(deps.readScopedPeriod).not.toHaveBeenCalled();
  });

  it('does not read a snapshot when no current formal self scope is available', async () => {
    const deps = reads({ resolveCurrentSelfScope: async () => null });
    expect(await readSelfAttendancePage(undefined, now, deps)).toEqual({ state: 'unavailable' });
    expect(deps.readScopedPeriod).not.toHaveBeenCalled();
    expect(deps.recheckScopedPeriod).not.toHaveBeenCalled();
  });

  it('rejects a mismatched actor or staff on the snapshot before checking the receipt', async () => {
    for (const wrong of [{ ...binding, actorId: 'synthetic-other-actor' }, { ...binding, scope: { ...scope, staffId: 'synthetic-other-staff' } }]) {
      const deps = reads({ readScopedPeriod: async () => ({ ...accepted, binding: wrong }) });
      expect(await readSelfAttendancePage(undefined, now, deps)).toEqual({ state: 'unavailable' });
      expect(deps.recheckScopedPeriod).not.toHaveBeenCalled();
    }
  });

  it('holds on revocation, version change or a different snapshot before rendering', async () => {
    for (const receipt of [null, { ...fresh, binding: { ...binding, grantVersion: 6 } },
      { ...fresh, binding: { ...binding, modeVersion: 3 } }, { ...fresh, snapshotVersion: 18 }, { ...fresh, headVersion: 45 }]) {
      expect(await readSelfAttendancePage(undefined, now, reads({ recheckScopedPeriod: async () => receipt })))
        .toEqual({ state: 'unavailable' });
    }
  });

  it('shows a neutral failure on the still-authorized page but not after an unavailable read and grant loss', async () => {
    const resolveCurrentSelfScope = vi.fn<SelfAttendancePageReads['resolveCurrentSelfScope']>()
      .mockResolvedValueOnce(binding).mockResolvedValueOnce(binding);
    const connected = await readSelfAttendancePage(undefined, now, reads({ resolveCurrentSelfScope, readScopedPeriod: async () => null }));
    expect(connected).toMatchObject({ state: 'visible', view: { state: 'failed' } });
    expect(resolveCurrentSelfScope).toHaveBeenCalledTimes(2);

    resolveCurrentSelfScope.mockResolvedValueOnce(binding).mockResolvedValueOnce(null);
    const revoked = await readSelfAttendancePage(undefined, now, reads({ resolveCurrentSelfScope, readScopedPeriod: async () => null }));
    expect(revoked).toEqual({ state: 'unavailable' });
  });

  it('retains a neutral read error rather than showing empty records or zero for incomplete or stale evidence', async () => {
    for (const deps of [
      reads({ readScopedPeriod: async () => ({ ...accepted, snapshot: { ...snapshot, complete: false } }) }),
      reads({ recheckScopedPeriod: async () => ({ ...fresh, currentRevisions: { ...fresh.currentRevisions, shifts: 'new-revision' } }) }),
    ]) {
      const page = await readSelfAttendancePage(undefined, now, deps);
      if (page.state !== 'visible') throw new Error('expected neutral error on the authorized page');
      const result = render(<SelfAttendancePageView page={page} />);
      expect(screen.getByRole('alert').textContent).toContain('勤怠・申請を読み込めませんでした。');
      expect(screen.queryByText('0時間0分')).toBeNull();
      expect(screen.queryByText(/表示する申請はありません/)).toBeNull();
      const refresh = screen.getByRole('button', { name: 'この月を再読み込み' }).closest('form')!;
      expect(refresh.getAttribute('action')).toBe('/app/attendance-v2/me');
      expect(refresh.method).toBe('get');
      expect(Object.fromEntries(new FormData(refresh))).toEqual({ month: '2027-01' });
      result.unmount();
    }
  });
});


describe('same-month verified routes (#306)', () => {
  it('only displays fixed, same-month links after positive separate admission', async () => {
    const probe = vi.fn(async () => true);
    const deps = reads({readScopedVerifiedMonthEntry: probe});
    const page = await readSelfAttendancePage('2027-01', now, deps);
    expect(probe).toHaveBeenCalledExactlyOnceWith(binding, '2027-01');
    expect(deps.recheckScopedPeriod).toHaveBeenCalledAfter(probe);
    if (page.state !== 'visible') throw new Error('expected visible');
    render(<SelfAttendancePageView page={page} />);
    const nav = within(screen.getByRole('navigation', {name:'この月の本人確認'}));
    expect(nav.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      'actuals','confirmed-schedule','holiday-calendar','month-closure',
    ].map(route => '/app/attendance-v2/me/'+route+'?month=2027-01'));
    expect(JSON.stringify(page)).not.toContain(binding.actorId);
    expect(nav.queryByRole('link',{name:/給与|他の職員|設定/})).toBeNull();
  });
  it('does not use a refresh hint, an unselected day or an out-of-month day for the actuals link', async () => {
    const page = await readSelfAttendancePage('2027-01', now, reads({ readScopedVerifiedMonthEntry: async () => true }));
    if (page.state !== 'visible') throw new Error('expected visible');
    for (const sourceDay of [
      { state: 'choose' }, { state: 'unconfirmed-source', workDate: '2027-02-01' },
    ] as const) {
      const view = render(<SelfAttendancePageView page={{ ...page, sourceDay }} refreshSourceDate="2027-01-10" />);
      expect(screen.queryByRole('link', { name: /の実働を確認$/ })).toBeNull();
      expect(screen.getByRole('link', { name: '確認済み実働を開く' }).getAttribute('href'))
        .toBe('/app/attendance-v2/me/actuals?month=2027-01');
      view.unmount();
    }
  });
  it('hides links on unavailable independent admission, without deleting ordinary monthly view',async()=>{
    for (const probe of [async()=>false, async()=>{throw Error('read unavailable');}]) {
      const page=await readSelfAttendancePage('2027-01',now,reads({readScopedVerifiedMonthEntry:probe}));
      if(page.state!=='visible')throw Error('ordinary view must remain');
      render(<SelfAttendancePageView page={page}/>);
      expect(screen.getByRole('heading',{name:'マイ勤怠'})).toBeTruthy();
      expect(screen.queryByRole('navigation',{name:'この月の本人確認'})).toBeNull();
      cleanup();
    }
  });
  it('does not render a previously admitted navigation after a self receipt changes',async()=>{
    const probe=vi.fn(async()=>true);
    expect(await readSelfAttendancePage('2027-01',now,reads({readScopedVerifiedMonthEntry:probe,recheckScopedPeriod:async()=>null}))).toEqual({state:'unavailable'});
  });
  it('offers the independently admitted read-only destinations when the snapshot is not generated, but never after failed reauthorization',async()=>{
    const probe=vi.fn(async()=>true);
    const resolve=vi.fn<SelfAttendancePageReads['resolveCurrentSelfScope']>().mockResolvedValue(binding);
    const recheck=vi.fn<NonNullable<SelfAttendancePageReads['recheckCurrentSelfScope']>>().mockResolvedValue(binding);
    const page=await readSelfAttendancePage('2027-01',now,reads({resolveCurrentSelfScope:resolve,recheckCurrentSelfScope:recheck,readScopedVerifiedMonthEntry:probe,readScopedPeriod:async()=>null}));
    expect(page).toMatchObject({state:'visible',view:{state:'failed'},verifiedMonthEntry:true});
    expect(probe).toHaveBeenCalledAfter(recheck);
    expect(resolve).toHaveBeenCalledTimes(1);
    if(page.state!=='visible')throw Error('expected independently admitted navigation');
    render(<SelfAttendancePageView page={page}/>);
    expect(screen.getByRole('navigation',{name:'この月の本人確認'})).toBeTruthy();
    expect(screen.queryByText('0時間0分')).toBeNull();
    cleanup();
    probe.mockClear();
    recheck.mockResolvedValueOnce(null);
    expect(await readSelfAttendancePage('2027-01',now,reads({resolveCurrentSelfScope:resolve,recheckCurrentSelfScope:recheck,readScopedVerifiedMonthEntry:probe,readScopedPeriod:async()=>null}))).toEqual({state:'unavailable'});
    expect(probe).not.toHaveBeenCalled();
    const legacy=await readSelfAttendancePage('2027-01',now,reads({readScopedVerifiedMonthEntry:probe,readScopedPeriod:async()=>null}));
    expect(legacy).toMatchObject({state:'visible',view:{state:'failed'}});
    expect(legacy).not.toHaveProperty('verifiedMonthEntry');
    expect(probe).not.toHaveBeenCalled();
  });
});
