// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LaborPremiumType } from '@/utils/laborPremium';

const mocks = vi.hoisted(() => ({
  get: vi.fn(), update: vi.fn(), create: vi.fn(), disable: vi.fn(),
}));

vi.mock('@/app/actions/laborPremium', () => ({
  getLaborPremiumTypes: mocks.get,
  updateLaborPremiumType: mocks.update,
  createLaborPremiumType: mocks.create,
  disableLaborPremiumType: mocks.disable,
}));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => null }));

import LaborPremiumSettings from './LaborPremiumSettings';

const overtime = {
  id: 'overtime',
  name: '時間外',
  is_enabled: true,
  rate: 0.2637,
  calc_method: 'additive',
  builtin_type: 'overtime',
  night_start_hour: null,
  night_end_hour: null,
  overtime_daily_threshold_hours: null,
  overtime_weekly_threshold_hours: null,
  variable_working_hours_enabled: false,
  variable_overtime_period: null,
  variable_overtime_threshold_hours: null,
} satisfies LaborPremiumType;

async function openEditor(row: LaborPremiumType = overtime, layout: 'table' | 'card' = 'table') {
  render(<LaborPremiumSettings orgId="org" initialLaborPremiumTypes={[row]} />);
  // Both responsive entry points are rendered; the real CSS chooses which is shown.
  const edit = screen.getAllByRole('button', { name: '編集' });
  fireEvent.click(layout === 'card' ? edit[edit.length - 1] : edit[0]);
  return within(await screen.findByRole('dialog'));
}

function change(dialog: ReturnType<typeof within>, label: string, value: string) {
  fireEvent.change(dialog.getByLabelText(label), { target: { value } });
}

function save(dialog: ReturnType<typeof within>) {
  fireEvent.click(dialog.getByRole('button', { name: '保存' }));
}

afterEach(cleanup);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockResolvedValue({ ok: true, data: [] });
  mocks.update.mockResolvedValue({ ok: true, data: undefined });
  mocks.create.mockResolvedValue({ ok: true, data: undefined });
});

describe('勤務ルール設定の編集', () => {
  it.each(['table', 'card'] as const)('%sから名称だけ変更しても小数の率と未設定の閾値を送らない', async (layout) => {
    const dialog = await openEditor(overtime, layout);
    expect((dialog.getByLabelText('割り増し率 (%)') as HTMLInputElement).value).toBe('26.37');
    expect((dialog.getByLabelText('日次閾値 (h)') as HTMLInputElement).value).toBe('');
    expect((dialog.getByLabelText('週次閾値 (h)') as HTMLInputElement).value).toBe('');

    change(dialog, '種別名', '時間外（名称更新）');
    save(dialog);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'overtime', { name: '時間外（名称更新）' }));
  });

  it('以前は未設定だった日次閾値を明示的に入力するとその値だけ送る', async () => {
    const dialog = await openEditor();
    change(dialog, '日次閾値 (h)', '8');
    save(dialog);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'overtime', { overtime_daily_threshold_hours: 8 }));
  });

  it('既存の日次閾値を明示的に消したときだけnullを送り週次閾値は保全する', async () => {
    const dialog = await openEditor({ ...overtime, overtime_daily_threshold_hours: 7.25, overtime_weekly_threshold_hours: 40 });
    change(dialog, '日次閾値 (h)', '');
    save(dialog);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'overtime', { overtime_daily_threshold_hours: null }));
  });

  it('率の小数を明示的に変更したときは小数精度を保って保存する', async () => {
    const dialog = await openEditor();
    change(dialog, '割り増し率 (%)', '29.15');
    save(dialog);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'overtime', { rate: 0.2915 }));
  });

  it('等しい数値の表記を変えただけなら更新しない', async () => {
    const dialog = await openEditor();
    change(dialog, '割り増し率 (%)', '26.370');
    save(dialog);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('率を空にした場合は保存せず編集画面で入力を促す', async () => {
    const dialog = await openEditor();
    change(dialog, '割り増し率 (%)', '');
    save(dialog);

    expect(await dialog.findByText('割り増し率を入力してください。')).toBeTruthy();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('深夜開始だけ変更しても未設定の終了時刻は補完しない', async () => {
    const dialog = await openEditor({ ...overtime, id: 'night', builtin_type: 'night', night_start_hour: 22 });
    change(dialog, '深夜開始 (時)', '23');
    save(dialog);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'night', { night_start_hour: 23 }));
  });

  it('未設定の変形労働時間制を有効にした場合だけ初期設定を保存する', async () => {
    const dialog = await openEditor();
    fireEvent.click(dialog.getByLabelText('変形労働時間制を適用'));
    save(dialog);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'overtime', {
      variable_working_hours_enabled: true,
      variable_overtime_period: 'month',
      variable_overtime_threshold_hours: 160,
    }));
  });

  it('変形労働時間制を無効にする操作では保存済み閾値や集計期間を消さない', async () => {
    const dialog = await openEditor({
      ...overtime,
      overtime_daily_threshold_hours: 8,
      variable_working_hours_enabled: true,
      variable_overtime_period: 'week',
      variable_overtime_threshold_hours: 36,
    });
    fireEvent.click(dialog.getByLabelText('変形労働時間制を適用'));
    save(dialog);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'overtime', { variable_working_hours_enabled: false }));
  });

  it('有効な旧行の集計期間と閾値が未設定でも名前以外を補完しない', async () => {
    const dialog = await openEditor({ ...overtime, variable_working_hours_enabled: true });
    change(dialog, '種別名', '既存設定（名称更新）');
    save(dialog);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'overtime', { name: '既存設定（名称更新）' }));
  });
});
