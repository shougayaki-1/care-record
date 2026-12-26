// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => <button type="button">ログアウトしてやり直す</button> }));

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

describe('従来集計の用途表示', () => {
  const purpose = '従来の統計・予実管理で使う設定です。正式な勤務規則の承認や勤怠・給与の確定は行いません。';

  it.each(['table', 'card'] as const)('明示された用途と値を %s から確認でき、通常の編集操作を増やさない', async layout => {
    const dialog = await openEditor(overtime, layout);
    expect(screen.getByRole('dialog', { name: '従来集計用の割り増し種別を編集', description: purpose })).toBeTruthy();
    expect(dialog.getByLabelText('従来集計に変形労働時間制の設定を適用')).toBeTruthy();
    change(dialog, '種別名', '更新');
    save(dialog);
    await waitFor(() => expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'overtime', { name: '更新' }));
  });

  it('追加画面も同じ用途を読み上げ、確認のための追加操作を要求しない', async () => {
    render(<LaborPremiumSettings orgId="org" initialLaborPremiumTypes={[]} />);
    expect(screen.getAllByText('従来集計用の割り増し設定はありません。')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '種別を追加' }));
    const dialog = within(await screen.findByRole('dialog', { name: '従来集計用の割り増し種別を追加', description: purpose }));
    change(dialog, '種別名', '試験種別');
    fireEvent.click(dialog.getByRole('button', { name: '追加' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
  });

  it('読取失敗を空の設定とは表現せず、従来の再ログイン案内を維持する', async () => {
    mocks.get.mockResolvedValue({ ok: false, error: { code: 'SESSION_EXPIRED', message: '再ログインしてください。' } });
    render(<LaborPremiumSettings orgId="org" />);
    await screen.findByRole('button', { name: 'ログアウトしてやり直す' });
    expect(screen.queryByText('従来集計用の割り増し設定はありません。')).toBeNull();
    expect(screen.queryByRole('button', { name: '種別を追加' })).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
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
    fireEvent.click(dialog.getByLabelText('従来集計に変形労働時間制の設定を適用'));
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
    fireEvent.click(dialog.getByLabelText('従来集計に変形労働時間制の設定を適用'));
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

describe('勤務ルールの保存失敗', () => {
  it('編集時の保存拒否をダイアログ内に表示し、同じ入力を直して再送できる', async () => {
    mocks.update.mockResolvedValueOnce({
      ok: false,
      error: { code: 'VALIDATION_ERROR', message: '合成テスト: 種別名を確認してください。' },
    });
    const dialog = await openEditor();
    change(dialog, '種別名', '合成・変更後');
    save(dialog);

    const alert = await dialog.findByRole('alert');
    expect(alert.textContent).toContain('合成テスト: 種別名を確認してください。');
    expect((dialog.getByLabelText('種別名') as HTMLInputElement).value).toBe('合成・変更後');
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith('org', 'overtime', { name: '合成・変更後' });

    change(dialog, '種別名', '合成・修正済み');
    save(dialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.update).toHaveBeenNthCalledWith(2, 'org', 'overtime', { name: '合成・修正済み' });
    expect(mocks.get).toHaveBeenCalledExactlyOnceWith('org');
  });

  it('追加失敗の技術情報を表示せず、次に開いたフォームにエラーを残さない', async () => {
    mocks.create.mockRejectedValueOnce(new Error('synthetic-internal-error-do-not-display'));
    render(<LaborPremiumSettings orgId="org" initialLaborPremiumTypes={[overtime]} />);
    const open = () => fireEvent.click(screen.getByRole('button', { name: '種別を追加' }));
    open();
    const dialog = within(await screen.findByRole('dialog'));
    change(dialog, '種別名', '合成・新規');
    fireEvent.click(dialog.getByRole('button', { name: '追加' }));

    expect((await dialog.findByRole('alert')).textContent).toContain('処理に失敗しました。');
    expect(document.body.textContent).not.toContain('synthetic-internal-error-do-not-display');
    expect((dialog.getByLabelText('種別名') as HTMLInputElement).value).toBe('合成・新規');
    expect(mocks.get).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    open();
    const reopened = within(await screen.findByRole('dialog'));
    expect(reopened.queryByRole('alert')).toBeNull();
    expect((reopened.getByLabelText('種別名') as HTMLInputElement).value).toBe('');
  });

  it('セッション切れの場合は開いている編集ダイアログから復帰できる', async () => {
    mocks.update.mockResolvedValueOnce({
      ok: false,
      error: { code: 'SESSION_EXPIRED', message: 'セッションの期限が切れました。' },
    });
    const dialog = await openEditor();
    change(dialog, '種別名', '合成・セッション切れ');
    save(dialog);

    expect((await dialog.findByRole('alert')).textContent).toContain('セッションの期限が切れました。');
    expect(dialog.getByRole('button', { name: 'ログアウトしてやり直す' })).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });


  it.each([
    ['edit', 'edit'],
    ['edit', 'add'],
    ['add', 'add'],
  ] as const)('古い%sの成功・一覧再取得は新しい%sの入力・フォーカス・失敗表示を変えない', async (submittedMode, reopenedMode) => {
    const finish = submittedMode === 'edit' ? mocks.update : mocks.create;
    const next = reopenedMode === 'edit' ? mocks.update : mocks.create;
    let resolveSave!: (value: { ok: true; data: undefined }) => void;
    let resolveLoad!: (value: { ok: true; data: LaborPremiumType[] }) => void;
    finish.mockReturnValueOnce(new Promise(resolve => { resolveSave = resolve; }));
    mocks.get.mockReturnValueOnce(new Promise(resolve => { resolveLoad = resolve; }));
    render(<LaborPremiumSettings orgId="org" initialLaborPremiumTypes={[overtime]} />);

    const open = async (mode: 'edit' | 'add') => {
      const button = mode === 'edit'
        ? screen.getAllByRole('button', { name: '編集' })[0]
        : screen.getByRole('button', { name: '種別を追加' });
      fireEvent.click(button);
      return within(await screen.findByRole('dialog'));
    };
    const submit = (dialog: ReturnType<typeof within>, mode: 'edit' | 'add') =>
      fireEvent.click(dialog.getByRole('button', { name: mode === 'edit' ? '保存' : '追加' }));
    const submitted = await open(submittedMode);
    change(submitted, '種別名', '合成・先に送信');
    submit(submitted, submittedMode);
    fireEvent.click(submitted.getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const reopened = await open(reopenedMode);
    const field = reopened.getByLabelText('種別名') as HTMLInputElement;
    change(reopened, '種別名', '合成・新しい入力');
    field.focus();
    await act(async () => resolveSave({ ok: true, data: undefined }));

    expect(mocks.get).toHaveBeenCalledExactlyOnceWith('org');
    expect(screen.getByRole('dialog').contains(field)).toBe(true);
    expect(document.activeElement).toBe(field);
    await act(async () => resolveLoad({ ok: true, data: [overtime] }));
    expect(field.value).toBe('合成・新しい入力');
    expect(document.activeElement).toBe(field);

    next.mockResolvedValueOnce({ ok: false, error: { code: 'VALIDATION_ERROR', message: '合成・新しい失敗' } });
    submit(reopened, reopenedMode);
    expect((await reopened.findByRole('alert')).textContent).toContain('合成・新しい失敗');
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it('閉じた編集の遅い失敗を開き直した別フォーム内に付けず一覧へ出す', async () => {
    let rejectPending!: (error: unknown) => void;
    mocks.update.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectPending = reject; }));
    const dialog = await openEditor();
    change(dialog, '種別名', '合成・閉じた編集');
    save(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getAllByRole('button', { name: '編集' })[0]);
    const reopened = within(await screen.findByRole('dialog'));

    await act(async () => rejectPending(new Error('synthetic late failure')));
    expect(reopened.queryByRole('alert')).toBeNull();
    fireEvent.click(reopened.getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await screen.findByRole('alert')).textContent).toContain('処理に失敗しました。');
  });

  it('古い保存の成功後に一覧再取得が失敗しても、開き直したフォームの入力とフォーカスを保つ', async () => {
    let resolveSave!: (value: { ok: true; data: undefined }) => void;
    let rejectLoad!: (reason: Error) => void;
    mocks.update.mockReturnValueOnce(new Promise(resolve => { resolveSave = resolve; }));
    mocks.get.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectLoad = reject; }));
    const submitted = await openEditor();
    change(submitted, '種別名', '合成・先に送信');
    save(submitted);
    fireEvent.click(submitted.getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getAllByRole('button', { name: '編集' })[0]);
    const reopened = within(await screen.findByRole('dialog'));
    const field = reopened.getByLabelText('種別名') as HTMLInputElement;
    change(reopened, '種別名', '合成・新しい入力');
    field.focus();
    await act(async () => resolveSave({ ok: true, data: undefined }));
    expect(mocks.get).toHaveBeenCalledExactlyOnceWith('org');
    expect(screen.getByRole('dialog').contains(field)).toBe(true);
    await act(async () => rejectLoad(new Error('synthetic refresh failure')));

    expect(screen.queryByRole('dialog')?.contains(field)).toBe(true);
    expect(field.value).toBe('合成・新しい入力');
    expect(document.activeElement).toBe(field);
    expect(reopened.queryByRole('alert')).toBeNull();

    fireEvent.click(reopened.getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await screen.findByRole('alert')).textContent).toContain('処理に失敗しました。');
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
