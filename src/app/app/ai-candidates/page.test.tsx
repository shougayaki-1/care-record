// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReviewRow } from '@/components/ui/AiImportReviewTable';

type ReviewControls = {
  rows: ReviewRow[];
  onRowChange: (id: string, changes: Partial<ReviewRow>) => void;
  onApproveRow: (id: string) => Promise<boolean>;
};
let controls: ReviewControls;

type Sort = { column: string; ascending: boolean };

const mocks = vi.hoisted(() => ({
  target: '',
  candidateFilter: vi.fn(),
  read: vi.fn(),
  candidatePage: vi.fn(),
  rpc: vi.fn(),
  approve: vi.fn(),
  org: { id: 'org-1', effectivePermissions: { management: { reports: true } } },
}));

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mocks.target) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: mocks.org }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('@/components/ui/ToastProvider', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));
vi.mock('@/app/actions/aiCandidates', () => ({ approveAiCandidate: mocks.approve }));
vi.mock('@/components/record/RecordListFilterBar', () => ({ RecordListFilterBar: () => null }));
vi.mock('@/components/ui/AiImportReviewTable', () => ({
  AiImportReviewTable: (props: ReviewControls) => {
    controls = props;
    return <div>{props.rows.map((row) => <p key={row.id}>{row.fileName}:{row.status}</p>)}</div>;
  },
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from(table: string) {
      let organizationId: string | undefined;
      const ordering: Sort[] = [];
      const query = {
        select: () => query,
        eq: (field: string, value: string) => { if (field === 'organization_id') organizationId = value; if (field === 'id') mocks.candidateFilter(value); return query; },
        order: (column: string, { ascending = true } = {}) => {
          ordering.push({ column, ascending });
          return query;
        },
        is: () => query,
        limit: (count: number) => table === 'ai_import_candidates'
          ? mocks.candidatePage(organizationId, ordering, count)
          : mocks.read(table, organizationId),
        in: () => mocks.read(table, organizationId),
        then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) =>
          Promise.resolve(mocks.read(table, organizationId)).then(resolve, reject),
      };
      return query;
    },
    rpc: mocks.rpc,
  },
}));

import Page from './page';

const candidate = {
  id: 'candidate-1',
  source_file_name: '合成候補.pdf',
  payload: {
    meta: {
      date: '2026-12-21', start_at: '09:00', end_at: '10:00',
      client_name: '合成利用者', helper_names: ['合成担当'],
      client_id_candidate: 'client-1', helper_id_candidates: ['staff-1'],
    },
    values: {}, confidence: 'high', warnings: [],
  },
};
const readSuccess = (table: string) => ({
  count: table === 'form_templates' ? 0 : 1,
  data: {
    ai_import_candidates: [candidate],
    clients: [{ id: 'client-1', name: '合成利用者' }],
    staffs: [{ id: 'staff-1', name: '合成担当' }],
    form_templates: [],
  }[table] ?? [],
  error: null,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.target = '';
  mocks.org = { id: 'org-1', effectivePermissions: { management: { reports: true } } };
  mocks.read.mockImplementation(readSuccess);
  mocks.candidatePage.mockImplementation((organizationId) => mocks.read('ai_import_candidates', organizationId));
});
afterEach(cleanup);

describe('submitted candidate list recovery', () => {
  it.each(['clients', 'staffs', 'form_templates'])('holds approval when %s data is incomplete', async table => {
    mocks.read.mockImplementation((name: string) => name === table
      ? { ...readSuccess(name), count: 1001 } : readSuccess(name));
    render(<Page />);
    expect(await screen.findByRole('button', { name: '再読み込み' })).toBeTruthy();
    expect(screen.queryByText('合成候補.pdf:pending')).toBeNull();
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it.each([false, true])('does not choose between duplicate client forms (reversed=%s)', async reverse => {
    const data = ['first', 'second'].map(id => ({ client_id: 'client-1', schema: [{ id, label: id, type: 'text' }] }));
    mocks.read.mockImplementation((table: string) => table === 'form_templates'
      ? { data: reverse ? data.reverse() : data, count: 2, error: null } : readSuccess(table));
    render(<Page />);
    expect(await screen.findByText('記録フォームを読み込めませんでした。')).toBeTruthy();
    expect(screen.queryByText('合成候補.pdf:pending')).toBeNull();
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it('does not treat an existing non-array schema as an absent form', async () => {
    mocks.read.mockImplementation((table: string) => table === 'form_templates'
      ? { data: [{ client_id: 'client-1', schema: {} }], count: 1, error: null } : readSuccess(table));
    render(<Page />);
    expect(await screen.findByText('記録フォームを読み込めませんでした。')).toBeTruthy();
    expect(screen.queryByText('合成候補.pdf:pending')).toBeNull();
  });

  it('holds the read when the staff total is unavailable', async () => {
    mocks.read.mockImplementation((table: string) => table === 'staffs'
      ? { ...readSuccess(table), count: null } : readSuccess(table));
    render(<Page />);
    expect(await screen.findByText(/一覧が揃わない/)).toBeTruthy();
    expect(screen.queryByText('合成候補.pdf:pending')).toBeNull();
  });

  it('keeps a complete set of 1000 staff available', async () => {
    const data = Array.from({ length: 1000 }, (_, index) => ({ id: String(index), name: '担当' + index }));
    mocks.read.mockImplementation((table: string) => table === 'staffs'
      ? { data, count: 1000, error: null } : readSuccess(table));
    render(<Page />);
    expect(await screen.findByText('合成候補.pdf:pending')).toBeTruthy();
  });

  it('rejects a capped page of 1000 clients when the exact total is 1001', async () => {
    const data = Array.from({ length: 1000 }, (_, index) => ({ id: String(index), name: '合成' + index }));
    mocks.read.mockImplementation((table: string) => table === 'clients'
      ? { data, count: 1001, error: null } : readSuccess(table));
    render(<Page />);
    expect(await screen.findByText(/一覧が揃わない/)).toBeTruthy();
    expect(mocks.read.mock.calls.some(([table]) => table === 'form_templates')).toBe(false);
  });

  it('retries a returned candidate read error after showing only a safe message', async () => {
    mocks.read.mockImplementationOnce(() => ({ data: null, error: { message: 'internal details' } }));
    render(<Page />);
    expect(await screen.findByText(/AI取込候補を読み込めませんでした/)).toBeTruthy();
    expect(screen.queryByText('internal details')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }));
    expect(await screen.findByText('合成候補.pdf:pending')).toBeTruthy();
    expect(mocks.read.mock.calls.filter(([table]) => table === 'ai_import_candidates')).toEqual([
      ['ai_import_candidates', 'org-1'], ['ai_import_candidates', 'org-1'],
    ]);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it('ends loading on a rejected form read without displaying partial candidates', async () => {
    mocks.read.mockImplementation((table: string) => table === 'form_templates'
      ? Promise.reject(new Error('synthetic offline')) : readSuccess(table));
    render(<Page />);
    const retry = await screen.findByRole('button', { name: '再読み込み' });
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText('合成候補.pdf:pending')).toBeNull();
    expect(screen.queryByText('synthetic offline')).toBeNull();
    mocks.read.mockImplementation(readSuccess);
    fireEvent.click(retry);
    expect(await screen.findByText('合成候補.pdf:pending')).toBeTruthy();
  });

  it('announces a pending retry without replacing the focused button, and does not repeat the read while pending', async () => {
    let rejectRetry!: (reason: Error) => void;
    mocks.candidatePage.mockResolvedValueOnce({ data: null, error: { message: 'private synthetic read error' } });
    mocks.candidatePage.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectRetry = reject; }));
    render(<Page />);
    const retry = await screen.findByRole('button', { name: '再読み込み' });
    retry.focus();
    fireEvent.click(retry);

    expect(screen.getByRole('status').textContent).toContain('AI取込候補を再読み込み中です。');
    expect(screen.getByRole('button', { name: '再読み込み' })).toBe(retry);
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(retry);
    fireEvent.click(retry);
    expect(mocks.candidatePage).toHaveBeenCalledTimes(2);

    await act(async () => rejectRetry(new Error('private synthetic retry error')));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: '再読み込み' })).toBe(retry);
    expect(retry.getAttribute('aria-disabled')).not.toBe('true');
    expect(document.activeElement).toBe(retry);
    expect(screen.queryByText(/private synthetic/)).toBeNull();

    fireEvent.click(retry);
    expect(await screen.findByText('合成候補.pdf:pending')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '再読み込み' })).toBeNull();
    expect(mocks.candidatePage).toHaveBeenCalledTimes(3);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: '確認する記録' }));
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it('does not move focus after a successful retry if the user focused another control', async () => {
    let resolveRetry!: (value: ReturnType<typeof readSuccess>) => void;
    mocks.candidatePage.mockResolvedValueOnce({ data: null, error: { message: 'synthetic read error' } });
    mocks.candidatePage.mockReturnValueOnce(new Promise((resolve) => { resolveRetry = resolve; }));
    render(<><button type="button">別の操作</button><Page /></>);
    const retry = await screen.findByRole('button', { name: '再読み込み' });
    retry.focus();
    fireEvent.click(retry);
    const other = screen.getByRole('button', { name: '別の操作' });
    other.focus();

    await act(async () => resolveRetry(readSuccess('ai_import_candidates')));
    expect(screen.getByText('合成候補.pdf:pending')).toBeTruthy();
    expect(document.activeElement).toBe(other);
  });

  it('does not focus the result heading while the document is in a background tab', async () => {
    let resolveRetry!: (value: ReturnType<typeof readSuccess>) => void;
    mocks.candidatePage.mockResolvedValueOnce({ data: null, error: { message: 'synthetic read error' } });
    mocks.candidatePage.mockReturnValueOnce(new Promise((resolve) => { resolveRetry = resolve; }));
    render(<Page />);
    const retry = await screen.findByRole('button', { name: '再読み込み' });
    retry.focus();
    fireEvent.click(retry);
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);

    try {
      await act(async () => resolveRetry(readSuccess('ai_import_candidates')));
      expect(screen.getByText('合成候補.pdf:pending')).toBeTruthy();
      expect(document.activeElement).not.toBe(screen.queryByRole('heading', { name: '確認する記録' }));
    } finally {
      hasFocus.mockRestore();
    }
  });

  it('does not move focus when a previous workspace retry succeeds late', async () => {
    let resolveOld!: (value: ReturnType<typeof readSuccess>) => void;
    mocks.candidatePage.mockResolvedValueOnce({ data: null, error: { message: 'synthetic read error' } });
    mocks.candidatePage.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }));
    const view = render(<><button type="button">事業所を切替</button><Page /></>);
    const retry = await screen.findByRole('button', { name: '再読み込み' });
    retry.focus();
    fireEvent.click(retry);
    mocks.org = { ...mocks.org, id: 'org-2' };
    view.rerender(<><button type="button">事業所を切替</button><Page /></>);
    const switcher = screen.getByRole('button', { name: '事業所を切替' });
    switcher.focus();
    await screen.findByText('合成候補.pdf:pending');

    await act(async () => resolveOld(readSuccess('ai_import_candidates')));
    expect(document.activeElement).toBe(switcher);
    expect(screen.queryByRole('button', { name: '再読み込み' })).toBeNull();
  });

  it('does not let an obsolete read failure replace the current list', async () => {
    let rejectOld!: (error: Error) => void;
    mocks.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }));
    const view = render(<Page />);
    mocks.org = { ...mocks.org, id: 'org-2' };
    view.rerender(<Page />);
    expect(await screen.findByText('合成候補.pdf:pending')).toBeTruthy();
    await act(async () => rejectOld(new Error('synthetic offline')));
    expect(screen.getByText('合成候補.pdf:pending')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '再読み込み' })).toBeNull();
  });
});

describe('AI candidate list limit', () => {
  function mockCandidateCount(count: number) {
    mocks.read.mockImplementation((table: string) => table === 'ai_import_candidates'
      ? {
        data: Array.from({ length: count }, (_, index) => ({
          ...candidate,
          id: `candidate-${index + 1}`,
          source_file_name: `合成候補${index + 1}.pdf`,
        })),
        error: null,
      }
      : readSuccess(table));
  }

  it('tells reviewers when the newest 100 may not be the complete list', async () => {
    mockCandidateCount(100);
    render(<Page />);
    expect(await screen.findByText(/表示上限の100件に達しました/)).toBeTruthy();
    expect(screen.getByText('合成候補100.pdf:pending')).toBeTruthy();
    expect(mocks.read.mock.calls.filter(([table]) => table === 'ai_import_candidates')).toEqual([
      ['ai_import_candidates', 'org-1'],
    ]);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it('shows 100 as a lower bound for staff waiting for review', async () => {
    mocks.org = { ...mocks.org, effectivePermissions: { management: { reports: false } } };
    mockCandidateCount(100);
    render(<Page />);
    expect(await screen.findByText(/100件以上/)).toBeTruthy();
    expect(screen.queryByText('合成候補100.pdf:pending')).toBeNull();
  });

  it('keeps the same 100 candidates at a timestamp tie, without moving the older candidate ahead', async () => {
    const syntheticRows = Array.from({ length: 102 }, (_, index) => ({
      ...candidate,
      id: '00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
      source_file_name: `同着候補${index + 1}.pdf`,
      created_at: index === 0 ? '2026-12-20T00:00:00Z' : '2026-12-21T00:00:00Z',
    }));
    let input = syntheticRows.toReversed();
    mocks.candidatePage.mockImplementation((_org, ordering: Sort[], limit: number) => ({
      data: input.toSorted((a, b) => {
        for (const { column, ascending } of ordering) {
          if (column !== 'created_at' && column !== 'id') throw new Error('Unexpected ordering');
          const compare = a[column].localeCompare(b[column]);
          if (compare) return ascending ? compare : -compare;
        }
        return 0;
      }).slice(0, limit),
      error: null,
    }));

    const first = render(<Page />);
    expect(await screen.findByText('同着候補2.pdf:pending')).toBeTruthy();
    expect(screen.getByText('同着候補101.pdf:pending')).toBeTruthy();
    expect(screen.queryByText('同着候補1.pdf:pending')).toBeNull();
    expect(screen.queryByText('同着候補102.pdf:pending')).toBeNull();
    first.unmount();

    input = syntheticRows;
    render(<Page />);
    expect(await screen.findByText('同着候補2.pdf:pending')).toBeTruthy();
    expect(screen.getByText('同着候補101.pdf:pending')).toBeTruthy();
    expect(screen.queryByText('同着候補1.pdf:pending')).toBeNull();
    expect(screen.queryByText('同着候補102.pdf:pending')).toBeNull();
    expect(mocks.candidatePage.mock.calls).toEqual(Array.from({ length: 2 }, () => [
      'org-1', [{ column: 'created_at', ascending: false }, { column: 'id', ascending: true }], 100,
    ]));
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it('does not carry over the previous workspace’s limit notice', async () => {
    mockCandidateCount(100);
    const view = render(<Page />);
    expect(await screen.findByText(/表示上限の100件に達しました/)).toBeTruthy();

    mockCandidateCount(99);
    mocks.org = { ...mocks.org, id: 'org-2' };
    view.rerender(<Page />);
    await screen.findByText('合成候補99.pdf:pending');
    expect(screen.queryByText(/表示上限の100件に達しました/)).toBeNull();
    expect(screen.queryByText('合成候補100.pdf:pending')).toBeNull();
  });
});

describe('reviewed candidate approval', () => {
  async function approve(date: string, startAt: string, endAt: string) {
    render(<Page />);
    await screen.findByText('合成候補.pdf:pending');
    act(() => controls.onRowChange(candidate.id, { date, startAt, endAt, travelMethod: 'none', travelCostYen: '0' }));
    await act(async () => { await controls.onApproveRow(candidate.id); });
  }

  it.each([
    ['2026-12-26', '16:30', '17:00', '2026-12-26T07:30:00.000Z', '2026-12-26T08:00:00.000Z'],
    ['2024-02-29', '23:30', '10:00', '2024-02-29T14:30:00.000Z', '2024-03-01T01:00:00.000Z'],
  ])('uses the corrected JST interval on %s', async (date, start, end, startAt, endAt) => {
    mocks.approve.mockResolvedValueOnce({ ok: true, data: { reportId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } });
    await approve(date, start, end);
    expect(mocks.approve).toHaveBeenCalledWith(expect.objectContaining({ startAt, endAt }));
    expect(controls.rows).toHaveLength(0);
  });

  it.each([
    ['2026-02-29', '12:00', '13:00'],
    ['2026-04-31', '12:00', '13:00'],
    ['2026-04-30', '12:00', '24:00'],
    ['2026-04-30', '12:00', '12:00'],
  ])('holds impossible intervals %s %s %s', async (date, start, end) => {
    await approve(date, start, end);
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(controls.rows[0].saveError).toContain('記録日・開始時刻・終了時刻を修正してください');
    expect(screen.getByText(/記録日・開始時刻・終了時刻を修正してください/)).toBeTruthy();
    expect(screen.queryByText(/もう一度承認/)).toBeNull();
  });

  it('does not dismiss the row for an invalid success payload', async () => {
    mocks.approve.mockResolvedValueOnce({ ok: true, data: { reportId: 'null' } });
    await approve('2026-12-26', '16:30', '17:00');
    expect(controls.rows[0].saveError).toContain('承認結果を確認できません');
  });

  it('keeps the existing business error and does not report an unknown result', async () => {
    mocks.approve.mockResolvedValueOnce({ ok: false, error: { code: 'NOT_FOUND', message: '対象スタッフが見つかりません' } });
    await approve('2026-12-26', '16:30', '17:00');
    expect(screen.getByText('対象スタッフが見つかりません')).toBeTruthy();
    expect(controls.rows[0].saveError).toContain('承認に失敗しました');
  });

  it('retains edits and directs the reviewer to check before retrying a lost response', async () => {
    mocks.approve.mockRejectedValueOnce(new Error('private transport details'));
    await approve('2026-12-26', '16:30', '17:00');
    expect(mocks.approve).toHaveBeenCalledTimes(1);
    expect(controls.rows[0].startAt).toBe('16:30');
    expect(controls.rows[0].saveError).toContain('承認結果を確認できません');
    expect(screen.getByText(/承認結果を確認できません/)).toBeTruthy();
    expect(screen.queryByText(/private transport details/)).toBeNull();
  });
});

it('filters an explicit MCP candidate to the current Web organization without approving it', async () => {
  const id = 'dddddddd-0000-4000-8000-000000000001';
  mocks.target = 'candidate_id=' + id;
  mocks.candidatePage.mockResolvedValue({ data: [{ ...candidate, id }], error: null });
  render(<Page />);
  expect(await screen.findByText('合成候補.pdf:pending')).toBeTruthy();
  expect(screen.getByRole('link', { name: '候補一覧に戻る' }).getAttribute('href')).toBe('/app/ai-candidates');
  expect(mocks.candidateFilter).toHaveBeenCalledWith(id);
  expect(mocks.candidatePage).toHaveBeenCalledWith('org-1', expect.any(Array), 1);
  expect(mocks.approve).not.toHaveBeenCalled();
});
it('does not turn an ambiguous or invalid MCP link into an unfiltered candidate list', async () => {
  mocks.target = 'candidate_id=not-a-uuid&candidate_id=another';
  render(<Page />);
  expect(await screen.findByText('候補IDを確認できません。候補一覧から選択してください。')).toBeTruthy();
  expect(screen.getByRole('link', { name: '候補一覧に戻る' }).getAttribute('href')).toBe('/app/ai-candidates');
  expect(mocks.candidatePage).not.toHaveBeenCalled();
});

it('allows returning to the pending list when the selected candidate has been processed', async () => {
  mocks.target = 'candidate_id=dddddddd-0000-4000-8000-000000000001';
  mocks.candidatePage.mockResolvedValueOnce({ data: [], error: null });
  const view = render(<Page />);
  expect(await screen.findByText(/指定した候補はこの事業所で確認できません/)).toBeTruthy();
  expect(screen.getByRole('link', { name: '候補一覧に戻る' }).getAttribute('href')).toBe('/app/ai-candidates');
  mocks.target = '';
  view.rerender(<Page />);
  expect(await screen.findByText('合成候補.pdf:pending')).toBeTruthy();
  expect(mocks.candidatePage).toHaveBeenLastCalledWith('org-1', expect.any(Array), 100);
  expect(mocks.approve).not.toHaveBeenCalled();
});
