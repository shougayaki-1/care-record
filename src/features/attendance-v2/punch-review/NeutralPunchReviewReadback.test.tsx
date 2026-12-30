// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { NeutralPunchReviewReadback } from './NeutralPunchReviewReadback';

afterEach(cleanup);

describe('neutral review readback presentation', () => {
  it('does not present an absent assessment or absent suggestion as an approval', () => {
    const { rerender } = render(<NeutralPunchReviewReadback status="not_evaluated" />);
    expect(screen.getByText('未評価：確認候補の有無は不明です。')).toBeTruthy();
    rerender(<NeutralPunchReviewReadback status="no_review_suggested" />);
    expect(screen.getByText(/勤務内容を確認済みという意味ではありません/)).toBeTruthy();
    rerender(<NeutralPunchReviewReadback status="review_suggested" />);
    expect(screen.getByText(/確認候補あり/)).toBeTruthy();
    expect(screen.getByText(/異常や違反を確定せず/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
