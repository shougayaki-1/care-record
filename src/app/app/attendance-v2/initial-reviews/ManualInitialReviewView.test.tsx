// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
