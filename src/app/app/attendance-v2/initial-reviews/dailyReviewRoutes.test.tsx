import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Initial from './[caseId]/page';
import Correction from './[caseId]/revision/page';
import DailyQueue from './page';
import type { InitialReviewReturnParams } from './dailyReviewReturn';
import { INITIAL_REVIEW_PATH } from './reviewPresentation';

const mocks = vi.hoisted(() => ({
  permitted: vi.fn(), notFound: vi.fn((): never => { throw Error('not found'); }),
  read: vi.fn(), queue: vi.fn(), prepare: vi.fn(), write: vi.fn(), confirm: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('./manualInitialReviewPorts', () => ({ manualInitialReviewPorts: { permitted: mocks.permitted } }));
vi.mock('./manualInitialReviewWeb', () => ({
  manualReviewTodayJst: () => '2026-07-01', readManualInitialReview: mocks.read,
  readManualReviewQueue: mocks.queue, confirmManualInitialReview: mocks.confirm,
}));
vi.mock('../manualRevisionServer', () => ({ prepareManualCorrection: mocks.prepare, writeManualCorrection: mocks.write }));
vi.mock('../ManualCorrectionPanel', () => ({
  ManualCorrectionPanel: ({ href, back, backLabel }: { href: string; back: string; backLabel?: string }) =>
    <><a href={href}>readback</a><a href={back}>{backLabel ?? '元の勤務へ戻る'}</a></>,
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
