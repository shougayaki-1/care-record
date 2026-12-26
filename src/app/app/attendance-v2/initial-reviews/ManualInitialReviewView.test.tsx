// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualInitialReviewView } from './ManualInitialReviewView';
import type { InitialReviewDisplay, ReviewOutcome } from './reviewPresentation';
afterEach(cleanup);
const record: InitialReviewDisplay = { workDate: '2026-06-30', workerLabel: '合成職員', workedSeconds: 3600,
  decisionState: 'pending', intervals: [{ kind: 'work', from: '09:00:00', until: '10:00:00' }] };
const readback = '/app/attendance-v2/initial-reviews/31100000-0000-4000-8000-000000000001?returnDate=2026-06-30';
const daily = '/app/attendance-v2/initial-reviews?workDate=2026-06-30';

describe('manual initial review completion', () => {
  it.each(['approved', 'remanded', 'changed', 'unknown', 'held', 'denied'] as const)(
    'retains the same date and original readback after %s with no automatic resend', async outcome => {
      const submit = vi.fn(async (): Promise<ReviewOutcome> => outcome);
      render(<ManualInitialReviewView record={record} submit={submit} readbackHref={readback} />);
      if (outcome === 'remanded') {
        fireEvent.click(screen.getByRole('button', { name: '差し戻す' }));
        fireEvent.change(screen.getByRole('textbox', { name: '差し戻し理由' }), { target: { value: '合成理由' } });
        fireEvent.click(screen.getByRole('button', { name: '差し戻しを確定' }));
      } else {
        fireEvent.click(screen.getByRole('button', { name: 'この勤務を承認' }));
        fireEvent.click(screen.getByRole('button', { name: '承認を確定' }));
      }
      await waitFor(() => expect(screen.getByRole('link', { name: '現在の状態を確認' }).getAttribute('href')).toBe(readback));
      expect(screen.getByRole('link', { name: '対象日の審査一覧へ' }).getAttribute('href')).toBe(daily);
      expect(screen.queryByRole('button', { name: 'この勤務を承認' })).toBeNull();
      expect(submit).toHaveBeenCalledOnce();
      if (outcome === 'changed') expect(screen.getByRole('alert').textContent).toContain('勤務日・勤務と休憩の区間・承認状態');
      const alert = screen.getByRole(outcome === 'approved' || outcome === 'remanded' ? 'status' : 'alert');
      await waitFor(() => expect(document.activeElement).toBe(alert));
    },
  );
});

describe('manual review interval evidence', () => {
  const split: InitialReviewDisplay = {
    ...record, workDate: '2026-12-31', workedSeconds: 12599,
    intervals: [
      { kind: 'work', from: '20:00:00', until: '21:00:00' },
      { kind: 'break', from: '21:00:00', until: '21:15:01' },
      { kind: 'work', from: '21:15:01', until: '22:00:00' },
      { kind: 'break', from: '22:00:00', until: '22:15:00' },
      { kind: 'work', from: '22:15:00', until: '24:00:00' },
    ],
  };
  it.each(['この勤務を承認', '差し戻す'])('keeps exact split breaks and the midnight boundary in %s', async name => {
    const submit = vi.fn();
    render(<ManualInitialReviewView record={split} submit={submit} readbackHref={readback}/>);
    fireEvent.click(screen.getByRole('button', { name }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(split.workDate)).toBeTruthy();
    expect(dialog.getByText(/提出された勤務時間：3時間29分59秒/)).toBeTruthy();
    expect(dialog.getByText(/休憩区間の合計：0時間30分1秒/)).toBeTruthy();
    expect(dialog.getAllByRole('listitem')).toHaveLength(5);
    expect(dialog.getByText(/休憩：21:00:00 ～ 21:15:01/)).toBeTruthy();
    expect(dialog.getByText(/勤務：22:15:00 ～ 24:00:00/)).toBeTruthy();
    expect(dialog.getByText(/翌日0時/)).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });

  it('does not infer that an unrecorded break lasted zero seconds', () => {
    render(<ManualInitialReviewView record={record} submit={vi.fn()} readbackHref={readback}/>);
    expect(screen.getByText(/休憩区間の申告はありません/)).toBeTruthy();
    expect(screen.queryByText(/休憩区間の合計|翌日0時/)).toBeNull();
  });
});
