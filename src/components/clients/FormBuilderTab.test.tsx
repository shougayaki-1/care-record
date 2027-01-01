// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FormBuilderTab } from './FormBuilderTab';

afterEach(cleanup);

it.each(['select', 'multicheckbox'] as const)('identifies each %s option operation, including duplicate and empty labels', type => {
  const onMoveOption = vi.fn();
  const onRemoveOption = vi.fn();
  render(<FormBuilderTab
    formItems={[{ id: 'question', label: '選択テスト', type, required: false, options: '合成,合成,' }]}
    onOpenCopy={vi.fn()} onAddField={vi.fn()} onRemoveField={vi.fn()}
    onUpdateField={vi.fn()} onMoveField={vi.fn()} onMoveFieldTo={vi.fn()}
    getOptions={options => options?.split(',') ?? []}
    onUpdateOption={vi.fn()} onAddOption={vi.fn()} onRemoveOption={onRemoveOption} onMoveOption={onMoveOption}
  />);
  fireEvent.click(screen.getByRole('button', { name: /選択テスト/, expanded: false }));

  expect((screen.getByRole('button', { name: '選択肢 1「合成」を上へ' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '選択肢 3「未入力」を下へ' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '選択肢 2「合成」を上へ' }));
  expect(onMoveOption).toHaveBeenLastCalledWith(0, 1, 'up');
  fireEvent.click(screen.getByRole('button', { name: '選択肢 2「合成」を下へ' }));
  expect(onMoveOption).toHaveBeenLastCalledWith(0, 1, 'down');
  fireEvent.click(screen.getByRole('button', { name: '選択肢 3「未入力」を削除' }));
  expect(onRemoveOption).toHaveBeenLastCalledWith(0, 2);
});
