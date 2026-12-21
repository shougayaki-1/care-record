// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  rpc: vi.fn(),
  approve: vi.fn(),
  org: { id: 'org-1', effectivePermissions: { management: { reports: true } } },
}));

vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: mocks.org }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('@/hooks/useAsyncRecordAction', () => ({
  useAsyncRecordAction: () => ({ pending: false, error: null, run: vi.fn(), isRunning: () => false }),
}));
vi.mock('@/app/actions/aiCandidates', () => ({ approveAiCandidate: mocks.approve }));
vi.mock('@/components/record/RecordListFilterBar', () => ({ RecordListFilterBar: () => null }));
vi.mock('@/components/ui/AiImportReviewTable', () => ({
  AiImportReviewTable: ({ rows }: { rows: { id: string; fileName: string; status: string }[] }) => (
    <div>{rows.map((row) => <p key={row.id}>{row.fileName}:{row.status}</p>)}</div>
  ),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from(table: string) {
      let organizationId: string | undefined;
      const query = {
        select: () => query,
        eq: (field: string, value: string) => { if (field === 'organization_id') organizationId = value; return query; },
        order: () => query,
        is: () => query,
        limit: () => mocks.read(table, organizationId),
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
  mocks.org = { id: 'org-1', effectivePermissions: { management: { reports: true } } };
  mocks.read.mockImplementation(readSuccess);
});
afterEach(cleanup);

describe('submitted candidate list recovery', () => {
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
