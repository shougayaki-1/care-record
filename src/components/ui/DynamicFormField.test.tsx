// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DynamicFormField, type DynamicFormItem, type DynamicFormValue } from './DynamicFormField';

afterEach(cleanup);

const choices: { type: 'multicheckbox' | 'select'; role: 'checkbox' | 'radio'; value: DynamicFormValue; nextValue: DynamicFormValue }[] = [
  { type: 'multicheckbox', role: 'checkbox', value: ['朝'], nextValue: ['朝', '昼'] },
  { type: 'select', role: 'radio', value: '朝', nextValue: '昼' },
];

describe.each(choices)('$type', ({ type, role, value, nextValue }) => {
  const item: DynamicFormItem = { id: 'choice', type, label: 'ケア項目', options: '朝,昼', hasDetail: true, detailMode: 'always' };

  it('keeps the value visible and blocks pointer and focus while disabled', () => {
    const onChange = vi.fn();
    const onDetailChange = vi.fn();
    render(<DynamicFormField item={item} value={value} detailValue="合成の詳細" disabled onChange={onChange} onDetailChange={onDetailChange} />);

    const selected = screen.getByRole<HTMLInputElement>(role, { name: '朝' });
    const other = screen.getByRole<HTMLInputElement>(role, { name: '昼' });
    const detail = screen.getByRole<HTMLInputElement>('textbox', { name: '詳細・補足' });

    expect(selected.checked).toBe(true);
    expect(detail.value).toBe('合成の詳細');
    for (const control of [selected, other, detail]) {
      expect(control.disabled).toBe(true);
      control.focus();
      expect(document.activeElement).not.toBe(control);
    }
    other.click();
    expect(other.checked).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(onDetailChange).not.toHaveBeenCalled();
  });

  it('restores normal editing when a temporary disabled state ends', () => {
    const onChange = vi.fn();
    const onDetailChange = vi.fn();
    const props = { item, value, onChange, onDetailChange };
    const { rerender } = render(<DynamicFormField {...props} disabled />);
    rerender(<DynamicFormField {...props} disabled={false} />);

    const other = screen.getByRole<HTMLInputElement>(role, { name: '昼' });
    expect(other.disabled).toBe(false);
    fireEvent.click(other);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(nextValue);
    fireEvent.change(screen.getByRole('textbox', { name: '詳細・補足' }), { target: { value: '編集後' } });
    expect(onDetailChange).toHaveBeenCalledExactlyOnceWith('編集後');
  });
});
