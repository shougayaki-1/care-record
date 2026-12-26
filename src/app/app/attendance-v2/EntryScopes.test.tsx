// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { EntryScopes } from './EntryScopes';

afterEach(cleanup);
const own = { title: '本人の勤怠', description: '本人用', content: <a href="/a">本人</a> };
const review = { title: '審査・締め', description: '担当用', content: <a href="/b">審査</a> };

it('filters admitted purposes locally and restores the original list', () => {
  render(<EntryScopes stages={[own, null, review]} />);
  const button = screen.getByRole('button', { name: own.title });
  fireEvent.click(button);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('link').getAttribute('href')).toBe('/a');
  fireEvent.click(screen.getByRole('button', { name: 'すべて' }));
  expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/a','/b']);
});

it('drops a stale selection and omits controls for a single purpose', () => {
  const { rerender } = render(<EntryScopes stages={[own, review]} />);
  fireEvent.click(screen.getByRole('button', { name: review.title }));
  rerender(<EntryScopes stages={[own, null]} />);
  expect(screen.queryByRole('group')).toBeNull();
  expect(screen.queryByText(review.title)).toBeNull();
  expect(screen.getByRole('link').getAttribute('href')).toBe('/a');
});
