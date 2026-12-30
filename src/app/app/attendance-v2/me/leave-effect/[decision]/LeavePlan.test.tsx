// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LeavePlan } from './LeavePlan';

afterEach(cleanup);
it.each(['custom','statutory'] as const)('projects only whole days from a released %s balance', kind => {
  render(<LeavePlan halfDays={9} kind={kind} asOf="2026-12-01" expires="2027-01-01" />);
  const field = screen.getByRole('textbox');
  for (const value of ['0', '-1', '5', '2.5', '1e0']) {
    fireEvent.change(field, { target: { value } });
    expect(screen.getByRole('status').textContent).not.toContain('取得後');
  }
  fireEvent.change(field, { target: { value: '4' } });
  expect(screen.getByRole('status').textContent).toContain('0.5日');
  fireEvent.change(field, { target: { value: '1' } });
  expect(screen.getByRole('status').textContent).toContain('3.5日');
  expect(screen.queryByRole('button')).toBeNull();
});
