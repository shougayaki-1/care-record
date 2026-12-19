// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordImagePicker } from './RecordImagePicker';

afterEach(cleanup);

describe('record image picker', () => {
  it('opens the file input once from the named button and passes the selected image through unchanged', () => {
    const onChange = vi.fn();
    const { container } = render(<RecordImagePicker disabled={false} hasSavedReport onChange={onChange} />);
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
    const open = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: '画像を添付' }));
    expect(open).toHaveBeenCalledOnce();
    expect(input.accept).toBe('image/*');
    const image = new File(['synthetic'], 'synthetic.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [image] } });
    expect(onChange).toHaveBeenCalledOnce();
    expect(input.files?.[0]).toBe(image);
  });

  it('does not open the picker while attachment is disabled', () => {
    const { container } = render(<RecordImagePicker disabled hasSavedReport={false} onChange={vi.fn()} />);
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
    const open = vi.spyOn(input, 'click');
    const button = screen.getByRole<HTMLButtonElement>('button', { name: '画像を添付' });
    expect(button.disabled).toBe(true);
    expect(input.disabled).toBe(true);
    fireEvent.click(button);
    expect(open).not.toHaveBeenCalled();
  });
});
