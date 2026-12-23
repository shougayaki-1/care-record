// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CorrectionReviewPanel, type CorrectionReviewCommand, type CorrectionReviewResult } from './CorrectionReviewPanel';

afterEach(cleanup);

const record = {
  reviewKey: 'c1',
  expectedRevision: 'synthetic-candidate-v2',
  state: 'pending',
  evidence: 'complete',
  subjectLabel: 'テスト職員A',
  workDate: '2026-12-20',
  previousApprovedSeconds: 7200,
  proposedSeconds: 3600,
  reason: '実働の時間を申請し直しました。',
  reviewOperations: { approve: true, remand: true },
} as const;

const confirm = (command: CorrectionReviewCommand): CorrectionReviewResult => ({
  status: 'confirmed', action: command.action, requestId: command.requestId, expectedRevision: command.expectedRevision,
  reviewKey: command.reviewKey,
});

describe('CorrectionReviewPanel (#291)', () => {
  it('renders 120→60 minutes and the reason without assuming a writer exists', () => {
    render(<CorrectionReviewPanel record={record} />);
    expect(screen.getByText('2時間0分')).toBeTruthy();
    expect(screen.getByText('1時間0分')).toBeTruthy();
    expect(screen.getByText('減少 1時間0分')).toBeTruthy();
    expect(screen.getByText(record.reason)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '承認を確認' })).toBeNull();
    expect(screen.queryByRole('button', { name: '差戻しを確認' })).toBeNull();
  });

  it('requires explicit operation grants independently and never enables an incomplete approval', () => {
    const submit = vi.fn(async (command: CorrectionReviewCommand) => confirm(command));
    const view = render(<CorrectionReviewPanel record={{ ...record, reviewOperations: undefined }} submitDecisionAction={submit} />);
    expect(screen.queryByRole('button')).toBeNull();
    view.rerender(<CorrectionReviewPanel record={{ ...record, evidence: 'incomplete' }} submitDecisionAction={submit} />);
    expect(screen.queryByRole('button', { name: '承認を確認' })).toBeNull();
    expect(screen.getByRole('button', { name: '差戻しを確認' })).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });

  it('withholds both operations when a prior application source has changed', () => {
    const submit = vi.fn(async (command: CorrectionReviewCommand) => confirm(command));
    render(<CorrectionReviewPanel record={{ ...record, evidence: 'source-changed' }} submitDecisionAction={submit} />);
    expect(screen.getByRole('alert').textContent).toContain('この画面では承認も差戻しもできません');
    expect(screen.queryByRole('button', { name: '承認を確認' })).toBeNull();
    expect(screen.queryByRole('button', { name: '差戻しを確認' })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it('withholds both decisions if the confirmed subject or date is missing', () => {
    const submit = vi.fn(async (command: CorrectionReviewCommand) => confirm(command));
    const view = render(<CorrectionReviewPanel record={{ ...record, subjectLabel: '' }} submitDecisionAction={submit} />);
    expect(screen.getByText(/職員名未確認/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    view.rerender(<CorrectionReviewPanel record={{ ...record, workDate: '2026-02-30' }} submitDecisionAction={submit} />);
    expect(screen.getByText(/勤務日未確認/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps unknown time separate from a confirmed zero and handles increases', () => {
    const view = render(<CorrectionReviewPanel record={{ ...record, previousApprovedSeconds: null, proposedSeconds: 0 }} />);
    expect(screen.getAllByText('未確認')).toHaveLength(2);
    expect(screen.getByText('0時間0分')).toBeTruthy();
    view.rerender(<CorrectionReviewPanel record={{ ...record, previousApprovedSeconds: 60, proposedSeconds: 120 }} />);
    expect(screen.getByText('増加 0時間1分')).toBeTruthy();
  });

  it('checks the exact selected revision and does not re-send while submitting', async () => {
    let finish!: (value: CorrectionReviewResult) => void;
    const submit = vi.fn<(command: CorrectionReviewCommand) => Promise<CorrectionReviewResult>>(
      () => new Promise(resolve => { finish = resolve; }),
    );
    render(<CorrectionReviewPanel record={record} submitDecisionAction={submit} />);
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    expect(submit).not.toHaveBeenCalled();
    const dialog = within(screen.getByRole('dialog', { name: 'この訂正案を承認しますか？' }));
    const button = dialog.getByRole('button', { name: 'この版を承認' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledOnce();
    const [command] = submit.mock.calls[0];
    expect(command).toMatchObject({ reviewKey: record.reviewKey, expectedRevision: record.expectedRevision, action: 'approve' });
    expect(command.requestId).toMatch(/^[0-9a-f-]{36}$/);
    await act(async () => finish(confirm(command)));
    expect(screen.getByRole('alert').textContent).toContain('この版の承認を確認しました');
    expect(screen.getByText('2時間0分')).toBeTruthy();
  });

  it('requires a reason before remanding, without sending a blank value or before confirmation', async () => {
    const submit = vi.fn(async (command: CorrectionReviewCommand) => confirm(command));
    render(<CorrectionReviewPanel record={record} submitDecisionAction={submit} />);
    fireEvent.click(screen.getByRole('button', { name: '差戻しを確認' }));
    const dialog = within(screen.getByRole('dialog', { name: 'この訂正案を差し戻しますか？' }));
    const reason = dialog.getByRole('textbox', { name: '差戻し理由' });
    const button = dialog.getByRole('button', { name: '理由を添えて差し戻す' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(reason, { target: { value: '  ' } });
    fireEvent.click(button);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(reason, { target: { value: '  終了時刻を再確認してください。  ' } });
    await act(async () => fireEvent.click(button));
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0][0]).toMatchObject({ action: 'remand', reason: '終了時刻を再確認してください。', expectedRevision: record.expectedRevision });
    expect(screen.getByRole('alert').textContent).toContain('この版の差戻しを確認しました');
  });

  it('does not call a mismatched receipt success or retry an ambiguous response', async () => {
    const submit = vi.fn(async (command: CorrectionReviewCommand) => ({ ...confirm(command), requestId: 'another-receipt' }) as CorrectionReviewResult);
    render(<CorrectionReviewPanel record={record} submitDecisionAction={submit} />);
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'この版を承認' })));
    expect(screen.getByRole('alert').textContent).toContain('再送せず');
    const review = screen.getByRole('button', { name: '承認を確認' }) as HTMLButtonElement;
    expect(review.disabled).toBe(true);
    fireEvent.click(review);
    expect(submit).toHaveBeenCalledOnce();
    expect(screen.queryByText(/この版の承認を確認しました/)).toBeNull();
  });

  it('does not call a receipt for a different review target success, even with matching versions and request', async () => {
    const submit = vi.fn(async (command: CorrectionReviewCommand): Promise<CorrectionReviewResult> => ({
      status: 'confirmed', action: command.action, expectedRevision: command.expectedRevision,
      requestId: command.requestId, reviewKey: 'c2',
    }));
    render(<CorrectionReviewPanel record={record} submitDecisionAction={submit} />);
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'この版を承認' })));
    expect(screen.getByRole('alert').textContent).toContain('処理の結果を確認できません');
    expect(screen.queryByText(/この版の承認を確認しました/)).toBeNull();
  });

  it('closes an open confirmation if operation rights are lost', () => {
    const submit = vi.fn(async (command: CorrectionReviewCommand) => confirm(command));
    const view = render(<CorrectionReviewPanel record={record} submitDecisionAction={submit} />);
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    view.rerender(<CorrectionReviewPanel record={{ ...record, reviewOperations: { approve: false, remand: true } }} submitDecisionAction={submit} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: '承認を確認' })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it('does not show a late success after operation rights are lost, even when granted again', async () => {
    let finish!: (value: CorrectionReviewResult) => void;
    const submit = vi.fn<(command: CorrectionReviewCommand) => Promise<CorrectionReviewResult>>(
      () => new Promise(resolve => { finish = resolve; }),
    );
    const view = render(<CorrectionReviewPanel record={record} submitDecisionAction={submit} />);
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    fireEvent.click(screen.getByRole('button', { name: 'この版を承認' }));
    view.rerender(<CorrectionReviewPanel record={{ ...record, reviewOperations: undefined }} submitDecisionAction={submit} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    view.rerender(<CorrectionReviewPanel record={record} submitDecisionAction={submit} />);
    await act(async () => finish(confirm(submit.mock.calls[0][0])));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/この版の承認を確認しました/)).toBeNull();
    expect(submit).toHaveBeenCalledOnce();
  });

  it('does not carry approval results over to a new candidate revision', async () => {
    let finish!: (value: CorrectionReviewResult) => void;
    const submit = vi.fn<(command: CorrectionReviewCommand) => Promise<CorrectionReviewResult>>(
      () => new Promise(resolve => { finish = resolve; }),
    );
    const view = render(<CorrectionReviewPanel record={record} submitDecisionAction={submit} />);
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    fireEvent.click(screen.getByRole('button', { name: 'この版を承認' }));
    view.rerender(<CorrectionReviewPanel record={{ ...record, expectedRevision: 'new-revision', proposedSeconds: 10_800 }} submitDecisionAction={submit} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => finish(confirm(submit.mock.calls[0][0])));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('3時間0分')).toBeTruthy();
    expect(screen.getByRole('button', { name: '承認を確認' })).toBeTruthy();
  });
});
