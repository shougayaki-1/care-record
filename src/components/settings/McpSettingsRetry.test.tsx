// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { McpImportSettings } from './McpImportSettings';
import { McpRecordReadSettings } from './McpRecordReadSettings';
import { McpPersonSearchSettings } from './McpPersonSearchSettings';
import { McpShiftReadSettings } from './McpShiftReadSettings';
import { McpShiftCreateSettings } from './McpShiftCreateSettings';
import { McpKpiSettings } from './McpKpiSettings';
import { McpShiftCancelSettings } from './McpShiftCancelSettings';
import { McpShiftUpdateSettings } from './McpShiftUpdateSettings';
import { McpRecordEditSettings } from './McpRecordEditSettings';
import { McpMasterEditSettings } from './McpMasterEditSettings';
import { McpReportTransitionSettings } from './McpReportTransitionSettings';

const mocks = vi.hoisted(() => ({
  write: vi.fn(),
  confirm: vi.fn(),
  Import: vi.fn(),
  RecordRead: vi.fn(),
  PersonSearch: vi.fn(),
  ShiftRead: vi.fn(),
  ShiftCreate: vi.fn(),
  Kpi: vi.fn(),
  ShiftCancel: vi.fn(),
  ShiftUpdate: vi.fn(),
  RecordEdit: vi.fn(),
  MasterEdit: vi.fn(),
  ReportTransition: vi.fn(),
}));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/app/actions/mcpControl', () => ({ getMcpImportControl: mocks.Import, setMcpImportControl: mocks.write }));
vi.mock('@/app/actions/mcpRecordReadControl', () => ({ getMcpRecordReadControl: mocks.RecordRead, setMcpRecordReadControl: mocks.write }));
vi.mock('@/app/actions/mcpPersonSearchControl', () => ({ getMcpPersonSearchControl: mocks.PersonSearch, setMcpPersonSearchControl: mocks.write }));
vi.mock('@/app/actions/mcpShiftReadControl', () => ({ getMcpShiftReadControl: mocks.ShiftRead, setMcpShiftReadControl: mocks.write }));
vi.mock('@/app/actions/mcpShiftCreateControl', () => ({ getMcpShiftCreateControl: mocks.ShiftCreate, setMcpShiftCreateControl: mocks.write }));
vi.mock('@/app/actions/mcpKpiControl', () => ({ getMcpKpiControl: mocks.Kpi, setMcpKpiControl: mocks.write }));
vi.mock('@/app/actions/mcpShiftCancelControl', () => ({ getMcpShiftCancelControl: mocks.ShiftCancel, setMcpShiftCancelControl: mocks.write }));
vi.mock('@/app/actions/mcpShiftUpdateControl', () => ({ getMcpShiftUpdateControl: mocks.ShiftUpdate, setMcpShiftUpdateControl: mocks.write }));
vi.mock('@/app/actions/mcpRecordEditControl', () => ({ getMcpRecordEditControl: mocks.RecordEdit, setMcpRecordEditControl: mocks.write }));
vi.mock('@/app/actions/mcpMasterEditControl', () => ({ getMcpMasterEditControl: mocks.MasterEdit, setMcpMasterEditControl: mocks.write }));
vi.mock('@/app/actions/mcpReportTransitionControl', () => ({ getMcpReportTransitionControl: mocks.ReportTransition, setMcpReportTransitionControl: mocks.write }));

const panels = [
  ['Import', McpImportSettings],
  ['RecordRead', McpRecordReadSettings],
  ['PersonSearch', McpPersonSearchSettings],
  ['ShiftRead', McpShiftReadSettings],
  ['ShiftCreate', McpShiftCreateSettings],
  ['Kpi', McpKpiSettings],
  ['ShiftCancel', McpShiftCancelSettings],
  ['ShiftUpdate', McpShiftUpdateSettings],
  ['RecordEdit', McpRecordEditSettings],
  ['MasterEdit', McpMasterEditSettings],
  ['ReportTransition', McpReportTransitionSettings],
] as const;
const stopped = { ok: true, data: { enabled: false, conditions: null, confirmed_at: null } };

beforeEach(() => {
  for (const [name] of panels) mocks[name].mockResolvedValue(stopped);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it.each(panels)('%s retries only its own read and preserves the neighboring draft', async (name, Panel) => {
  const [other, Neighbor] = panels[name === 'Import' ? 1 : 0];
  let resolve!: (value: typeof stopped) => void;
  mocks[name].mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await act(async () => {
    render(<><section aria-label="対象"><Panel organizationId="one" /></section><Neighbor organizationId="one" /></>);
  });
  const target = within(screen.getByRole('region', { name: '対象' }));
  const draft = screen.getByLabelText('AI提供先の確認結果・根拠');
  fireEvent.change(draft, { target: { value: '編集中' } });
  const retry = target.getByRole('button', { name: /再試行/ });
  fireEvent.click(retry);
  fireEvent.click(retry);
  expect(target.getByRole('progressbar')).toBeTruthy();
  expect(target.queryByRole('button')).toBeNull();
  await act(async () => resolve(stopped));
  expect(target.getAllByRole('textbox')).toHaveLength(6);
  expect(target.getByText(/事業所の設定: 停止中/)).toBeTruthy();
  expect(screen.getByDisplayValue('編集中')).toBe(draft);
  expect(mocks[name]).toHaveBeenCalledTimes(2);
  expect(mocks[other]).toHaveBeenCalledExactlyOnceWith('one');
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
});

it('keeps a failed retry read-only and drops a late recovery on organization switch', async () => {
  let resolve!: (value: unknown) => void;
  const denied = { ok: false, error: { code: 'FORBIDDEN', message: '権限なし' } };
  mocks.Kpi.mockResolvedValueOnce(denied).mockResolvedValueOnce(denied)
    .mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const view = render(<McpKpiSettings organizationId="one" />);
  fireEvent.click(await screen.findByRole('button', { name: /再試行/ }));
  const retry = await screen.findByRole('button', { name: /再試行/ });
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(retry);
  view.rerender(<McpKpiSettings organizationId="two" />);
  await screen.findByText(/事業所の設定: 停止中/);
  await act(async () => resolve({ ok: true, data: { enabled: true, conditions: null } }));
  expect(screen.queryByText(/事業所の設定: 有効/)).toBeNull();
  expect(mocks.Kpi).toHaveBeenLastCalledWith('two');
  expect(mocks.write).not.toHaveBeenCalled();
});

it('distinguishes import and shift reads when both fail', async () => {
  mocks.Import.mockRejectedValueOnce(new Error('offline'));
  mocks.ShiftRead.mockRejectedValueOnce(new Error('offline'));
  await act(async () => {
    render(<><McpImportSettings organizationId="one" /><McpShiftReadSettings organizationId="one" /></>);
  });
  const shift = screen.getByRole('button', { name: 'AIシフト参照の設定取得を再試行' });
  const send = screen.getByRole('button', { name: 'AI記録送信の設定取得を再試行' });
  await act(async () => { fireEvent.click(shift); });
  expect(screen.getByRole('button', { name: /再試行/ })).toBe(send);
  expect(mocks.Import).toHaveBeenCalledTimes(1);
  expect(mocks.ShiftRead).toHaveBeenCalledTimes(2);
  expect(mocks.write).not.toHaveBeenCalled();
});
