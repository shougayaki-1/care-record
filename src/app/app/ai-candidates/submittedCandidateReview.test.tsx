// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Page from './page';

const org = { id: 'org', effectivePermissions: { management: { reports: true } } };
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: org }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('@/hooks/useAsyncRecordAction', () => ({
  useAsyncRecordAction: () => ({ pending: false, run: vi.fn(), isRunning: () => false }),
}));
vi.mock('@/app/actions/aiCandidates', () => ({ approveAiCandidate: vi.fn() }));
vi.mock('@/components/record/RecordListFilterBar', () => ({ RecordListFilterBar: () => null }));

const rows: Record<string, unknown[]> = {
  ai_import_candidates: ['一', '二'].map(id => ({
    id, source_file_name: '合成' + id, payload: {
      meta: { date: '2026-12-21', start_at: '09:00', end_at: '10:00', client_name: '合成A',
        helper_names: ['担当'], client_id_candidate: null, helper_id_candidates: [] },
      values: { custom: '回答' + id }, warnings: [], confidence: 'high',
    },
  })),
  clients: [{ id: 'a', name: '合成Ａ' }, { id: 'b', name: '合成A' }],
  staffs: [{ id: 's', name: '担当' }],
  form_templates: [{ client_id: 'b', schema: [{ id: 'custom', label: '合成項目', type: 'text', required: false }] }],
};
vi.mock('@/lib/supabase', () => ({
  supabase: { from(table: string) {
    const query = {
      select: () => query, eq: () => query, order: () => query, is: () => query, limit: () => query, in: () => query,
      then: (resolve: (value: unknown) => void) => resolve({ data: rows[table], error: null }),
    };
    return query;
  } },
}));

afterEach(cleanup);

it('opens the chosen client form for the current row only and restores that row’s edits', async () => {
  render(<Page />);
  const open = async (index: number) => {
    const buttons = await screen.findAllByRole('button', { name: '内容を確認・修正' });
    fireEvent.click(buttons[index]);
    return within(await screen.findByRole('dialog'));
  };
  const choose = async () => {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /利用者/ }));
    fireEvent.click(await screen.findByRole('option', { name: '合成A' }));
  };
  const first = await open(0);
  expect(first.queryByDisplayValue('回答一')).toBeNull();
  await choose();
  fireEvent.change(await first.findByDisplayValue('回答一'), { target: { value: '修正一' } });
  fireEvent.click(first.getByText('閉じる'));
  const second = await open(1);
  expect(second.queryByDisplayValue('修正一')).toBeNull();
  await choose();
  expect(await second.findByDisplayValue('回答二')).toBeTruthy();
  fireEvent.click(second.getByText('閉じる'));
  expect(await (await open(0)).findByDisplayValue('修正一')).toBeTruthy();
});
