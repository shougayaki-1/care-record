import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { DynamicFormField } from './DynamicFormField';

const meta = {
  title: 'UI/DynamicFormField',
  component: DynamicFormField,
  args: { onChange: fn(), onDetailChange: fn() },
} satisfies Meta<typeof DynamicFormField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Text: Story = { args: { item: { id: 'note', label: '特記事項', type: 'text', required: true }, value: '' } };
export const Error: Story = { args: { item: { id: 'amount', label: '排尿量', type: 'number', required: true }, value: '', error: '入力してください' } };
export const MultipleChoice: Story = {
  args: { item: { id: 'meal', label: '食事介助', type: 'multicheckbox', options: '朝,昼,晩,その他', hasDetail: true }, value: [] },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByLabelText('朝'));
    await expect(args.onChange).toHaveBeenCalledWith(['朝']);
  },
};
export const Disabled: Story = { args: { item: { id: 'done', label: '実施済み', type: 'checkbox' }, value: true, disabled: true } };

export const DisabledChoiceGroups: Story = {
  args: { item: { id: 'choices', label: '食事', type: 'multicheckbox', options: '朝,昼' }, value: ['朝'], disabled: true },
  render: (args) => (
    <>
      <button type="button">前の操作</button>
      <DynamicFormField {...args} />
      <DynamicFormField
        {...args}
        item={{ id: 'selection', label: '時間帯', type: 'select', options: '午前,午後' }}
        value="午前"
      />
      <button type="button">次の操作</button>
    </>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const inputs = [...canvas.getAllByRole<HTMLInputElement>('checkbox'), ...canvas.getAllByRole<HTMLInputElement>('radio')];
    for (const input of inputs) {
      await expect(input).toBeDisabled();
      input.click();
    }
    await expect(canvas.getByRole('checkbox', { name: '朝' })).toBeChecked();
    await expect(canvas.getByRole('radio', { name: '午前' })).toBeChecked();
    await userEvent.click(canvas.getByRole('button', { name: '前の操作' }));
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: '次の操作' })).toHaveFocus();
    await expect(args.onChange).not.toHaveBeenCalled();
  },
};
