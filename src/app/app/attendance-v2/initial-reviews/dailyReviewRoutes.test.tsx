// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Initial from './[caseId]/page';
import Correction from './[caseId]/revision/page';
import DailyQueue from './page';
import type { InitialReviewReturnParams } from './dailyReviewReturn';
import { INITIAL_REVIEW_PATH } from './reviewPresentation';

const mocks = vi.hoisted(() => ({
  permitted: vi.fn(), notFound: vi.fn((): never => { throw Error('not found'); }),
  preview: vi.fn(), read: vi.fn(), queue: vi.fn(), prepare: vi.fn(), write: vi.fn(), confirm: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('./workbench/pendingReviewPorts', () => ({ pendingReviewPorts: {} }));
vi.mock('./manualInitialReviewPorts', () => ({ manualInitialReviewPorts: { permitted: mocks.permitted } }));
vi.mock('./manualInitialReviewWeb', () => ({
  manualReviewTodayJst: () => '2026-07-01', readManualInitialReview: mocks.read,
  readDailyApprovalPreview: mocks.preview, readManualReviewQueue: mocks.queue, confirmManualInitialReview: mocks.confirm,
}));
vi.mock('../manualRevisionServer', () => ({ prepareManualCorrection: mocks.prepare, writeManualCorrection: mocks.write }));
vi.mock('../ManualCorrectionPanel', () => ({
  ManualCorrectionPanel: ({ href, back, backLabel, initialReviewHref }: { href: string; back: string; backLabel?: string; initialReviewHref?: string }) =>
    <><a href={href}>readback</a><a href={back}>{backLabel ?? '元の勤務へ戻る'}</a>
      {initialReviewHref && <a href={initialReviewHref}>元の本人提出の確認へ戻る</a>}</>,
}));

const day = '2026-06-30';
const caseId = '31100000-0000-4000-8000-000000000001';
const detail = INITIAL_REVIEW_PATH + '/' + caseId;
const query = '?returnDate=' + day;
const list = INITIAL_REVIEW_PATH + '?workDate=' + day;
const record = { workDate: day, workerLabel: '合成職員', intervals: [], workedSeconds: 3600, decisionState: 'approved' };
function props(searchParams?: InitialReviewReturnParams) {
  return { params: Promise.resolve({ caseId }), searchParams: Promise.resolve(searchParams ?? {}) };
}
afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks(); mocks.notFound.mockImplementation(() => { throw Error('not found'); });
  mocks.permitted.mockReturnValue(true);
  mocks.read.mockResolvedValue({ state: 'ready', view: record, confirm: null });
  mocks.prepare.mockResolvedValue({ view: { workDate: day }, pin: {} });
  mocks.queue.mockResolvedValue({ state: 'ready', cases: [{ caseId, workDate: day, workerLabel: '合成職員' }] });
});
describe('daily origin, detail and correction return routes', () => {
  it('puts the proven daily origin on ready items, never on denied or held daily cases', async () => {
    expect(renderToStaticMarkup(await DailyQueue({ searchParams: Promise.resolve({ workDate: day }) }))).toContain(detail + query);
    mocks.queue.mockResolvedValue({ state: 'held' });
    expect(renderToStaticMarkup(await DailyQueue({ searchParams: Promise.resolve({ workDate: day }) }))).not.toContain(detail + query);
    mocks.queue.mockResolvedValue({ state: 'denied' });
    await expect(DailyQueue({ searchParams: Promise.resolve({ workDate: day }) })).rejects.toThrow('not found');
  });
  it('keeps the same-day list and carries the daily origin through correction and readback', async () => {
    const html = renderToStaticMarkup(await Initial(props({ returnDate: day })));
    expect(html).toContain('href="' + list + '"');
    expect(html).toContain(detail + '/revision' + query);
    expect(html).toContain('対象日の審査一覧へ');
    const correction = renderToStaticMarkup(await Correction(props({ returnDate: day })));
    expect(correction).toContain(detail + '/revision' + query);
    expect(correction).toContain('href="' + detail + query + '"');
    expect(correction).toContain('href="' + list + '"');
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it('does not let a held or denied detail, a mismatched origin, or mixed parameters reveal a daily target', async () => {
    mocks.read.mockResolvedValue({ state: 'held' });
    const html = renderToStaticMarkup(await Initial(props({ returnDate: day })));
    expect(html).not.toContain('workDate=');
    expect(html).not.toContain('returnDate=');
    mocks.read.mockResolvedValue({ state: 'denied' });
    await expect(Initial(props({ returnDate: day }))).rejects.toThrow('not found');
    mocks.read.mockResolvedValue({ state: 'ready', view: record, confirm: null });
    for (const input of [{ returnDate: '2026-06-29' }, { returnDate: day, returnMonth: '2026-06' }, { returnDate: [day, day] }]) {
      expect(renderToStaticMarkup(await Initial(props(input)))).not.toContain('returnDate=');
      const correction = renderToStaticMarkup(await Correction(props(input)));
      expect(correction).not.toContain('workDate=');
      expect(correction).not.toContain('returnDate=');
      expect(correction).toContain('href="' + detail + '"');
    }
  });
  it.each(['initial', 'correction'])('keeps the %s filter on readback and return, separate from daily navigation', async kind => {
    const input = { returnMonth: '2026-06', returnDay: day, returnAfter: caseId, returnKind: kind };
    const route = kind === 'initial' ? Initial : Correction;
    const html = renderToStaticMarkup(await route(props(input)));
    expect(html).toContain('/initial-reviews/workbench?month=2026-06&amp;workDate=' + day + '&amp;after=' + caseId + '&amp;kind=' + kind);
    const preserved = '?returnMonth=2026-06&amp;returnDay=' + day + '&amp;returnAfter=' + caseId + '&amp;returnKind=' + kind;
    expect(html).toContain(preserved);
    if (kind === 'correction') expect(html).toContain('href="' + detail + preserved + '"');
    expect(renderToStaticMarkup(await route(props({ ...input, returnDate: day })))).not.toContain('returnKind=');
  });
  it('preserves the existing workbench return and direct correction fallback', async () => {
    const input = { returnMonth: '2026-06', returnDay: day, returnAfter: '31100000-0000-4000-8000-000000000002' };
    for (const route of [Initial, Correction]) {
      const html = renderToStaticMarkup(await route(props(input)));
      expect(html).toContain('/initial-reviews/workbench?month=2026-06&amp;workDate=' + day + '&amp;after=' + input.returnAfter);
      expect(html).toContain('returnMonth=2026-06&amp;returnDay=' + day + '&amp;returnAfter=' + input.returnAfter);
    }
    expect(renderToStaticMarkup(await Correction(props()))).toContain('href="' + detail + '"');
  });
});

it('remounts the same case after a fresh authorized read so an open decision cannot follow a new version', async () => {
  const pending = (from: string, until: string, sourceRevision: number) => ({
    state: 'ready', confirm: { sourceRevision },
    view: { ...record, decisionState: 'pending', intervals: [{ kind: 'work', from, until }] },
  });
  mocks.read.mockResolvedValueOnce(pending('08:00:00', '09:00:00', 1))
    .mockResolvedValueOnce(pending('10:00:00', '11:00:00', 2));
  const { rerender } = render(await Initial(props({ returnDate: day })));
  const openRemand = async () => {
    fireEvent.click(screen.getByRole('button', { name: '差し戻す' }));
    return within(await screen.findByRole('dialog'));
  };
  const first = await openRemand();
  const draft = '開始時刻を確認してください';
  fireEvent.change(first.getByRole('textbox', { name: /差し戻し理由/ }), { target: { value: draft } });
  expect(first.getByDisplayValue(draft)).toBeTruthy();
  expect(first.getByRole('button', { name: '差し戻しを確定' }).hasAttribute('disabled')).toBe(false);

  rerender(await Initial(props({ returnDate: day })));
  expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
  expect(screen.queryByDisplayValue(draft)).toBeNull();
  expect(screen.queryByText('差し戻しを確定')).toBeNull();
  const latest = await openRemand();
  expect(latest.getByText(/勤務：10:00:00 ～ 11:00:00/)).toBeTruthy();
  expect(latest.getByDisplayValue('')).toBeTruthy();
  const confirm = latest.getByRole('button', { name: '差し戻しを確定' });
  expect(confirm.hasAttribute('disabled')).toBe(true);
  fireEvent.click(confirm);
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it('removes both old review routes while editing the selected day without reading a new queue', async () => {
  render(await DailyQueue({ searchParams: Promise.resolve({ workDate: day }) }));
  const date = screen.getByLabelText(/勤務日（日本時間）/);
  expect(screen.getByText(/審査対象日：2026-06-30/)).toBeTruthy();
  fireEvent.change(date, { target: { value: '2026-06-29' } });
  expect(screen.queryByText('合成職員')).toBeNull();
  expect(screen.queryByText('この日の審査待ち・訂正を確認')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('2026-06-29');
  fireEvent.change(date, { target: { value: day } });
  expect(screen.getByText('審査を開く').closest('a')?.getAttribute('href')).toBe(detail + query);
  expect(mocks.queue).toHaveBeenCalledTimes(1);
});

it('opens a fresh daily preview on demand and binds approval only to selected pending pins', async () => {
  const cases = [caseId, '31100000-0000-4000-8000-000000000002', '31100000-0000-4000-8000-000000000003',
    '31100000-0000-4000-8000-000000000004']
    .map((key, index) => ({ caseId: key, workDate: day, workerLabel: '合成' + index }));
  mocks.queue.mockResolvedValue({ state: 'ready', cases });
  const page = render(await DailyQueue({ searchParams: Promise.resolve({ workDate: day }) }));
  expect(screen.getByRole('link', { name: '初回提出の一括承認を確認' }).getAttribute('href')).toBe(list + '&preview=approve');
  expect(mocks.preview).not.toHaveBeenCalled();
  page.unmount();
  const items = cases.map((item, index) => ({
    caseId: item.caseId, confirm: index >= 2 ? null : { requestId: 'server-only-' + index },
    view: { ...record, workerLabel: item.workerLabel, decisionState: index === 2 ? 'approved' : 'pending',
      intervals: [{ kind: 'work', from: '09:00:00', until: '10:00:00' }] },
  }));
  mocks.preview.mockResolvedValue({ state: 'ready', items });
  mocks.confirm.mockResolvedValue('approved');
  const element = await DailyQueue({ searchParams: Promise.resolve({ workDate: day, preview: 'approve' }) });
  expect(JSON.stringify(element.props)).not.toContain('server-only');
  render(element);
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  expect(screen.getByText('対象外：承認済み')).toBeTruthy();
  expect(screen.getByText('対象外：この日の初回審査待ちに含まれていません')).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: /合成3/ })).toBeNull();
  fireEvent.click(screen.getAllByRole('checkbox')[1]);
  fireEvent.click(screen.getByRole('button', { name: '選択した1件を確認' }));
  expect(mocks.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '1件を承認' }));
  expect(await screen.findByText('承認しました。')).toBeTruthy();
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(items[1].confirm, { action: 'approve' }, expect.anything());
  expect((await screen.findAllByRole('link', { name: '現在の状態を確認' }))[1].getAttribute('href')).toBe(INITIAL_REVIEW_PATH + '/' + cases[1].caseId + query);
});
