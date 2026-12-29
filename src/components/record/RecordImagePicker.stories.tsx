import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, within } from 'storybook/test';
import { RecordImagePicker } from './RecordImagePicker';

const meta = {
  title: 'Record/RecordImagePicker',
  component: RecordImagePicker,
  args: { disabled: true, hasSavedReport: false, onChange: fn() },
} satisfies Meta<typeof RecordImagePicker>;
export default meta;
type Story = StoryObj<typeof meta>;

export const UnsavedRecord: Story = {
  render: args => <div data-testid="container"><RecordImagePicker {...args} /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole('button', { name: '画像を添付' });
    await expect(button).toBeDisabled();
    await expect(button).toHaveAccessibleDescription('記録未保存');
    const state = canvas.getByText('記録未保存');
    const container = canvas.getByTestId('container');
    const root = document.documentElement;
    const initial = root.style.fontSize;
    try {
      for (const width of [320, 360]) {
        container.style.width = `${width}px`;
        for (const size of ['100%', '200%']) {
          root.style.fontSize = size;
          const label = state.getBoundingClientRect();
          const bounds = button.getBoundingClientRect();
          await expect(label.bottom).toBeLessThanOrEqual(bounds.bottom);
          await expect(label.right).toBeLessThanOrEqual(bounds.right);
          await expect(label.top).toBeGreaterThanOrEqual(button.querySelector('svg')!.getBoundingClientRect().bottom);
          await expect(container.scrollWidth).toBeLessThanOrEqual(width);
        }
      }
    } finally {
      root.style.fontSize = initial;
      container.style.width = '';
    }
  },
};

export const SavedRecord: Story = {
  args: { disabled: false, hasSavedReport: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('button', { name: '画像を添付' })).toBeEnabled();
    await expect(canvas.queryByText('記録未保存')).not.toBeInTheDocument();
  },
};
